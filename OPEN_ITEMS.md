# Open Items

> **Archive (2026-12-21):** closed, shipped, resolved and historical entries, the old `## Closed` section and the `## Change Log` now live in [archive/OPEN_ITEMS_ARCHIVE_2026-12-21.md](archive/OPEN_ITEMS_ARCHIVE_2026-12-21.md), verbatim. This file lists only items that are still open, queued, in progress, parked or deferred. Item text below is unchanged from before the cleanup, so a status line can still read as it did when it was written (for example "SPEC LOCKED" or "PROPOSED").

## Open

**Current checkpoint (2026-12-24):** Live `gtho-mcp` is **v32** (`verify_jwt: false`, `TOOL_VERSION` `'16'`, 16 named reads, 83 calcs / 0 planned, schema 74), deployed from `be4d3846` (PR #790 boot-error hotfix) at 4:23:11 AM ET Dec 24, 2026 (Tim card t2650s10463, approved 4:21 AM ET), and boots healthy. Earlier that morning `gtho-mcp` v31, deployed from `ca9b9ba1` at 3:07:38 AM ET (Tim card t2647s10444), failed to boot (HTTP 503 `BOOT_ERROR`, `herd-intake.js` imported `checkFeedPlausibility`, which is not exported) and stayed down until v32 replaced it. `gtho-onboarding` is unchanged at v25 (from `e66c6017`, bundles `TOOL_VERSION` `'12'`). Rollback target: v30 source `e66c6017`. Forgejo `main` is `be4d3846` (PR #790); live app stamp `b2026-12-24.0839-be4d384`. The earlier checkpoint text follows.

**Previous checkpoint (2026-12-23):** prod schema stamp 74 (migration `074` applied 10:37:01 AM ET Dec 23, ledger #64 `20261223153701 invite_landing_rpc`, all 3 operations at stamp 74; Tim card t2601s10255, approved 10:33 AM ET; backup `gtho-v2-prod-2026-12-23-pre-074` parity 104 tables / 18,404 rows / 0 diffs). This PR releases schema 74 (`RELEASED_SCHEMA_VERSION = 74`, `HELD_SCHEMA_VERSIONS = []`). Forgejo `main` is `d242dff5` (youngstock PR #777), live app stamp `b2026-12-23.1541-d242dff`. The schema-73 dual redeploy is done: live `gtho-mcp` is v29 (`TOOL_VERSION` `'12'`) and `gtho-onboarding` is v24. After this release merges and is live, redeploy `gtho-mcp` and `gtho-onboarding` together again (Tim card t2601s10255). Code `TOOL_VERSION` stays `'12'`. Farm Assistant template stays `0.1.3`. OI-0359 remains live on `gtho-mcp` v29. All five Dec 18–20 bundles are live (Bundle 1 `OI-0349` PR #762, Bundle 2 `OI-0350` PR #763, plus `OI-0351` PR #764; Bundle 3 `OI-0352` PR #765; Bundle 4 `OI-0353` PR #766; Bundle 5 `OI-0354` 5A PR #767 and 5B PR #768 + #769). **Open follow-up:** the branded assistant link `https://mcp.getthehayout.com` (OI-0354 §5.3) still needs TLS/ingress (Homelab Build, in progress), then `GTHO_CONNECTOR_RESOURCE_URL=https://mcp.getthehayout.com` on `gtho-mcp` and the §5.3 checks. Tim `t2592u` (2026-12-23) unpaused the youngstock bundle and the listed follow-ups except OI-0221. OI-0356, OI-0357 and OI-0358 merged as PR #777 (`d242dff5`; #630 Option B merged first as PR #775 per Tim `t2598u`). Option A (`t2594s10206`): Assign newborn to dam stays on until it is turned off. Brief `session_briefs/OI-0356_0358_YOUNGSTOCK_BIRTH_FIELD_MODE_2026-12-23.md`. The rest of #441 stays paused. #630 Option B is merged on `main` as `783d6e74` (PR #775): an invite link opens Create your account. Migration 074 is applied on prod (ledger #64 `20261223153701`) and released by this PR; the farm name and invited-email prefill turn on once this release is live.

### #630 — First-time invited-user signup landing (Option B)

**Added:** 2026-12-23 | **Area:** auth / invites | **Priority:** 074 applied, released by this PR

**Status:** **074 APPLIED on prod (ledger #64 `20261223153701`, 10:37:01 AM ET; Tim card t2601s10255) — released by this PR, awaiting merge and the dual edge redeploy.** Brief [ISSUE_630_INVITE_LANDING_OPTION_B_2026-12-23.md](session_briefs/ISSUE_630_INVITE_LANDING_OPTION_B_2026-12-23.md). Tim t2595s10209: keep copyable shareable invite links (`#invite={uuid}`). No emailed invites. The link format, the member-management invite UI, and email sending are unchanged. Option B (t2597s10218): an invite link opens Create your account, with Already have an account? Log in still on the card. While 74 was held, the page used generic copy and empty editable fields. 074 is applied, and this release PR releases 74, so the farm name and the invited email prefill turn on once this release is live. `claim_pending_invite` then matches the invite email without regard to case. This release PR sets `RELEASED_SCHEMA_VERSION = 74` and `HELD_SCHEMA_VERSIONS = []`. `gtho-mcp` and `gtho-onboarding` are redeployed together after this release merges and is live (Tim card t2601s10255).

### OI-0354 follow-up — Branded assistant link `https://mcp.getthehayout.com` go-live

**Added:** 2026-12-21 (Step 3 cleanup; follow-up of OI-0354 Bundle 5A, PR #767) | **Area:** homelab infra / `gtho-mcp` secret / go-live | **Priority:** non-blocking infra follow-up

**Status:** **OPEN — TLS/ingress in progress with Homelab Build.** Brief `OI-0354_ONBOARDING_ASSISTANT_2026-12-20.md` §5.3 (design-scratch). The 5A code is live: Settings → Connected assistants shows and copies the address `gtho-mcp` advertises, and falls back to the Supabase function address. The public connection-details document sends `Access-Control-Allow-Origin: *`, and `gtho-mcp` v25 (`TOOL_VERSION` 9) is deployed. On 2026-12-21 the advertised `resource` was still `https://sxkmultsfsmfcijvsauf.supabase.co/functions/v1/gtho-mcp`, and the TLS handshake on `mcp.getthehayout.com` still failed, so the copied link is the working Supabase address for now.

**Go-live order (§5.3):** (1) serve `https://mcp.getthehayout.com` with valid TLS and forward it to `https://sxkmultsfsmfcijvsauf.supabase.co/functions/v1/gtho-mcp`, keeping the path after the host, the `Authorization` header and the request body; (2) set the `gtho-mcp` secret `GTHO_CONNECTOR_RESOURCE_URL=https://mcp.getthehayout.com` (redeploy `gtho-mcp` only if the setting does not take effect without it); (3) check that `GET https://mcp.getthehayout.com/.well-known/oauth-protected-resource` returns `"resource":"https://mcp.getthehayout.com"`, that Settings copies `https://mcp.getthehayout.com`, and that an assistant already connected through the Supabase address still connects; (4) only the farm owner approves connections, unchanged. Tim go-live card via Orchestrator.

### OI-0355 — Farm Assistant move of stored feed from one place to another

**Added:** 2026-12-21 | **Area:** connector / feed | **Priority:** the one new build Tim unpaused

**Status:** **RELEASED — Step 4 live.** Brief [OI-0355_MCP_BALE_TRANSFER_2026-12-21.md](session_briefs/OI-0355_MCP_BALE_TRANSFER_2026-12-21.md). Tim `t2578u`, 12:11 PM ET. One Farm Assistant insert on `batch_moves` (from place, to place, quantity) moves the amounts at both places in the same save. Pre-072 backup `gtho-v2-prod-2026-12-21-pre-072` verified (PGlite restore 104/104 tables, 18,288 rows, 0 mismatches). Migration `072` applied 1:46:29 PM ET (Tim card t2580s10155; ledger `20261221184629 connector_batch_transfer`; `operations.schema_version = 72` on all 3 operations). Migration `073` applied 8:57:28 AM ET Dec 23 (Tim card t2599s10239; ledger `20261223135728 connector_batch_atomics`; all 3 operations at stamp 73). Schema 73 released by PR #776; schema 74 released by this PR (`RELEASED_SCHEMA_VERSION = 74`, `HELD_SCHEMA_VERSIONS = []`). Forgejo `main` is `d242dff5` (PR #777), live app stamp `b2026-12-23.1541-d242dff`. The dual redeploy is done: live `gtho-mcp` v29 (`TOOL_VERSION` `'12'`) and `gtho-onboarding` v24. No web-app change. No trigger on `batch_moves`.

**F1–F3 (schema 73 released, dual redeploy done, 2026-12-23).** Brief [OI-0355_F1_F3_MCP_BATCH_ATOMICS_2026-12-23.md](session_briefs/OI-0355_F1_F3_MCP_BATCH_ATOMICS_2026-12-23.md). Tim `t2592u`. Migration `073` applied (ledger `20261223135728`). Schema 73 released. Dual redeploy done (Tim card t2599s10239): live `gtho-mcp` v29 is `TOOL_VERSION` `'12'` and `gtho-onboarding` is v24. Code `TOOL_VERSION` `'12'`. Farm Assistant template `0.1.3`.

- **F1 — live on `gtho-mcp` v29.** Direct edits of the amount stored at a place, a recorded move, or a batch's remaining are refused. Not gated on schema 73.
- **F2 — live.** A first placement creates the balance, on `gtho-mcp` v29 after the schema-73 dual redeploy.
- **F3 — live.** A feeding lowers the amount stored and what is left in the same save, on `gtho-mcp` v29 after the schema-73 dual redeploy.
- **Follow-up (not blocking, no new item number).** Assistant `insert` or `update` on `batch_adjustments` records the adjustment without changing stock. Point farmers to Adjust in the app.

### OI-0356 — Assign unassigned youngstock as a Field Mode option

**Added:** 2026-12-21 | **Area:** Field Mode / animals | **Priority:** merged (PR #777)

**Status:** **Merged as PR #777 (`d242dff5`), live.** Tim `t2592u` unpaused this item. Option A (Tim `t2594s10206`): Assign newborn to dam stays on for everyone, including a customised Field Mode list, until they turn it off. The off-marker is `assignnewborn:off`. Brief [OI-0356_0358_YOUNGSTOCK_BIRTH_FIELD_MODE_2026-12-23.md](session_briefs/OI-0356_0358_YOUNGSTOCK_BIRTH_FIELD_MODE_2026-12-23.md). #630 Option B merged first as PR #775 (Tim `t2598u`).

### OI-0357 — Record a birth in Field Mode

**Added:** 2026-12-21 | **Area:** Field Mode / animals | **Priority:** merged (PR #777)

**Status:** **Merged as PR #777 (`d242dff5`), live.** Tim `t2592u` unpaused this item. Record a birth is a Field Mode tile, off until turned on. With a dam it opens Record Calving. With no dam it saves one newborn and no calving record. Brief [OI-0356_0358_YOUNGSTOCK_BIRTH_FIELD_MODE_2026-12-23.md](session_briefs/OI-0356_0358_YOUNGSTOCK_BIRTH_FIELD_MODE_2026-12-23.md). #630 Option B merged first as PR #775 (Tim `t2598u`).

### OI-0358 — Assign youngstock and record a birth on the desktop Animal screen

**Added:** 2026-12-21 | **Area:** Animals / desktop | **Priority:** merged (PR #777)

**Status:** **Merged as PR #777 (`d242dff5`), live.** Tim `t2592u` unpaused this item. The Animals screen shows Assign newborn to dam and Record a birth beside Add animal, including when Culls is on. Brief [OI-0356_0358_YOUNGSTOCK_BIRTH_FIELD_MODE_2026-12-23.md](session_briefs/OI-0356_0358_YOUNGSTOCK_BIRTH_FIELD_MODE_2026-12-23.md). #630 Option B merged first as PR #775 (Tim `t2598u`).

### OI-0359 — Farm Assistant must show a preview and wait for a fresh yes before commit

**Added:** 2026-12-21 | **Area:** connector / Farm Assistant | **Priority:** the one fix Tim unpaused from #441

**Status:** **LIVE on `gtho-mcp` v29** (`TOOL_VERSION` `'12'`, guide version 2). Brief [OI-0359_MCP_PREVIEW_BEFORE_COMMIT_2026-12-21.md](session_briefs/OI-0359_MCP_PREVIEW_BEFORE_COMMIT_2026-12-21.md). Tim `t2585u`, Monday Dec 21, 2026, 4:36 PM ET, via Orchestrator. Under `can_save`, Farm Assistant called `insert` and chained `commit` in the same turn, without showing the preview and waiting for a fresh yes. The rule is on all five surfaces the assistant reads: the `insert`, `update`, `archive`, `file_feedback` and `commit` descriptions, a `next_step` on farm-assistant preview replies, the Farm Assistant guide (version 2), and bundled template 0.1.2. Guided-setup wording is unchanged; `gtho-onboarding` is v24. No migration in this item (`RELEASED_SCHEMA_VERSION` stayed 72). The rest of #441 stays paused.

### Summary table (rows for items still listed below; OI-0313 has only this row)

| Item | Scope | Current status |
|---|---|---|
| OI-0359 | Farm Assistant must show a preview and wait for a fresh yes before commit | **LIVE on `gtho-mcp` v29** (`TOOL_VERSION` `'12'`, guide v2). Guided setup unchanged (`gtho-onboarding` v24). The rest of #441 stays paused. Brief `session_briefs/OI-0359_MCP_PREVIEW_BEFORE_COMMIT_2026-12-21.md` |
| #630 | First-time invited signup landing | **074 APPLIED, released by this PR.** Invite links open Create your account. Shareable `#invite={uuid}` links stay. No emailed invites. 074 applied on prod (ledger #64 `20261223153701`). This release PR sets `RELEASED_SCHEMA_VERSION = 74`; `HELD_SCHEMA_VERSIONS = []`. Awaiting this PR merge, then a redeploy of `gtho-mcp` and `gtho-onboarding` together (Tim card t2601s10255). Brief `session_briefs/ISSUE_630_INVITE_LANDING_OPTION_B_2026-12-23.md` |
| OI-0355 | Farm Assistant move of stored feed from one place to another | **RELEASED — Step 4 live.** Migration `073` applied (ledger `20261223135728`); schema 73 released by PR #776; schema 74 released by this PR (`RELEASED_SCHEMA_VERSION = 74`, `HELD_SCHEMA_VERSIONS = []`). `main` `d242dff5`, stamp `b2026-12-23.1541-d242dff`. Dual redeploy done: live `gtho-mcp` v29 (`TOOL_VERSION` `'12'`), `gtho-onboarding` v24. Brief `session_briefs/OI-0355_MCP_BALE_TRANSFER_2026-12-21.md` |
| OI-0355 F1 | Direct balance or move edits through the assistant | **Live on `gtho-mcp` v29.** Direct edits of the amount stored, a recorded move, or remaining are refused. Not gated on schema 73. |
| OI-0355 F2 | First placement of an unplaced batch through the Farm Assistant | **Live** on `gtho-mcp` v29. Creates the balance |
| OI-0355 F3 | A feeding through the assistant is not one atomic save | **Live** on `gtho-mcp` v29. A feeding lowers the amount stored and what is left in the same save |
| OI-0355 follow-up | Assistant `insert` / `update` on `batch_adjustments` | **Not blocking, no new item number.** Records the adjustment without changing stock. Point farmers to Adjust in the app |
| OI-0356 | Assign unassigned youngstock as a configurable Field Mode option | **Merged as PR #777 (`d242dff5`), live.** Option A (`t2594s10206`): on until turned off (`assignnewborn:off`). Brief `session_briefs/OI-0356_0358_YOUNGSTOCK_BIRTH_FIELD_MODE_2026-12-23.md`. #630 Option B merged first as PR #775 (`t2598u`) |
| OI-0357 | Record a birth in Field Mode | **Merged as PR #777 (`d242dff5`), live.** Off until turned on. Dam known opens Record Calving; dam unknown saves one newborn. Same brief. #630 Option B merged first as PR #775 (`t2598u`) |
| OI-0358 | Assign youngstock and record a birth from the desktop Animal screen | **Merged as PR #777 (`d242dff5`), live.** Both buttons beside Add animal, including Culls. Same brief. #630 Option B merged first as PR #775 (`t2598u`) |
| OI-0208 | One running assistant chat with live transcription and answerable cards | Queued, not ready for Build — Design after the current fix batch ships |
| OI-0210 | Assistant entry across the whole app (schema-driven) | Being scoped by Design with Tim; not ready for Build |
| OI-0211 | iPhone voice captures audio without a turn; truthful connection state | **PARKED** 2026-12-23 (Tim `t2640s10404`, 7:01 PM ET: "OI-0211 A: Leave voice hidden and park OI-0211."). Nov 10 fixes shipped in PR #49 (`207c0299`); never retested on iPhone because OI-0268 hid the floating mic bar (Tim t1319s5157, 2026-11-22). Reopen only if Tim asks for voice back. |
| OI-0213 | Ordinary feeding-sheet mid-save storage failure is not atomic | Deferred — scope later; not ready for Build |
| OI-0214 | Manual-entry fix batch from the [form audit](session_briefs/FORM_ENTRY_AUDIT_2026-11-10.md) (FA-01–FA-11, FA-24–FA-28); FA-15a tagged stillborn | Ready for Build in locked order; FA-26 type/location pools and returned-feed batch A locked; 042/043 applied; prod stamp now 44; client contracts released at ceiling 44 (PR #56, published 2026-11-11) |
| OI-0217 | Full transactional CP-56 restore | Open — later, not scheduled; design required |
| OI-0218 | DB-level never-decrease guard for operations.schema_version | Open — later, not scheduled; no SQL now |
| OI-0221 | Stored forage budgeting and management (season budget, gamified view, surplus/deficit forecast) | PROPOSED 2026-11-16 — awaiting Tim; Build starts nothing; depends on OI-0220 (done) and OI-0222; budget storage needs a new migration (after applied 044); $56.66 Week of 11-12-26 cost confirmed (4:05–4:06 PM ET); 2026-11-17 6:28 AM ET (via Orchestrator): the shared OI-0224 run-rate panel also on the budget scorecard as a grazing-gamification element; N–S accepted at Design's recommendations (Tim, 6:39 AM ET, via Orchestrator); OI-0221 otherwise PROPOSED; **2026-11-23:** plan-and-savings core split out as **OI-0281** (Tim t1384u/t1385u; OI-0281 **LOCKED** t1387s5445 Pe1+Pm3+Pu1+Pw2); OI-0221 itself otherwise unchanged (PROPOSED) |
| OI-0223 | Show standard feed-unit labels in cards, details and reports instead of stored text | **LOCKED 2026-12-23** (Tim `t2640s10404`): standard feed-unit labels, plural when more than one of a unit. Display only. In build (Item #5b). |
| OI-0226 | Window integrity: group windows never outlive their event (backdated-close clamp, ordered save, arrival default, DB guard + stale-write refusal) | **PR A merged** as [#75](https://git.sarnford.com/Homelab/GTHO-v2/pulls/75) at `21f7caad`; **PR B merged** as [#78](https://git.sarnford.com/Homelab/GTHO-v2/pulls/78) at `7bf29a9d` (chain-only per-row sync ordering; Design accepted the approach, brief §7; known limit N6, PR C is the backstop); **PR C** (DB guard + stale-write refusal) open, not started; **sequenced after OI-0233** (Q6, Tim, 2026-11-18 ~3:56 PM ET, via Orchestrator); Q4 restore keeps backup `updated_at`; Q5 rejects saves >10 min ahead with fix-your-clock copy; restore exemption and K1 closure are Design gates before PR C; **stale-write refusal widened to all 54 farm tables with `updated_at` (OI-0230 slice E; Tim 1:35 PM ET "Yes, spec both"), [spec](session_briefs/SYNC_SERVER_GUARDS_2026-11-18.md) Part E, suggested split C1 stale-write / C2 window guard;** its Step 0 J3 - 4 rows need Tim's yes plus a backup. APPROVED 2026-11-17 (Tim, 11:01 AM ET, via Orchestrator); [brief](session_briefs/WINDOW_INTEGRITY_2026-11-17.md); PR A (a)+(c) client, PR B (b) sync ordering, PR C (d) migration gated on a clean audit, Tim's yes + backup per apply. **Addendum 2026-11-17 (Design, found in PR #75 review):** slice (a) extends to paddock windows in PR A, same batch as the group-window clamp; see brief §6 |
| OI-0228 | Internal ids shown in UI strings (window-closed toast, event and animal lists, feed transfer rows). #384 can close. | **DONE — LIVE at `b2026-12-23.1732-a516eb0` (PR #780, `a516eb04`, branch `fix/oi-0327-0228-tz-tests-ui-ids-r1`), merged Dec 23, 2026, 12:21 PM ET.** The UI names the paddock, group, or animal. Fallbacks are "another event", "another paddock", "Group", and "Unnamed". `retro-place.js` is gone. The Animals screen (`src/features/animals/index.js`) labels now follow the same rule. Field Mode is out of scope. |
| OI-0230 | Sync durability: silent save loss and the 23 Jun Resync revert | **PR 1 MERGED** as PR #82 at `d22e004` (A queue-first + B session / 0-row + D Resync on unconfirmed work only); Tim approved merge and publish ~3:56 PM ET via Orchestrator. As-built docs follow-up by Design, verified on `d22e004`. Known limit **K1** (lost-reply create then delete elsewhere; Resync recreates) remains until PR C. APPROVED 2026-11-18 (Tim, 1:00 PM ET; Resync design 1:10 PM ET; via Orchestrator); [brief](session_briefs/SYNC_DURABILITY_2026-11-18.md). Recovery by hand. Later: OI-0233 first, then OI-0226 PR C / E. No migration, RLS or data change without Tim's explicit yes plus a verified backup |
| OI-0231 | Docs map, PR docs rule and monthly docs drift check | APPROVED 2026-11-18 (Tim, 1:09 PM ET, via Orchestrator). `DOCS_MAP.md` added; rule in `AGENTS.md` ("Docs map rule"); Orchestrator checks the line before bringing merges to Tim; monthly drift check is a recurring Design task (1st of the month, about 9 AM ET, from Dec 1). **Build task:** CI check for the rule (spec in entry; not started). First cleanup = the OI-0230 sync chapters (done in this commit) |
| OI-0234 | One-time confirmed-bred May 1 backfill (2026 catch-up; tag 31 / 65 / Shenks exceptions) | **SPEC LOCKED (B1–B3).** Tim, 2026-11-19 ~6:53 AM ET, via Orchestrator: B1 cows only; B2 leave already-true alone; B3 stillbirth counts as calved. Parent land `f0122cdb` approved same morning. Supersedes OI-0232 Q3; [brief](session_briefs/CONFIRMED_BRED_MAY1_BACKFILL_2026-11-19.md). Depends on OI-0232 migration applied first (Tim's yes + backup). Then this write needs a **separate** yes + backup. Shenks = current members of `groups.name` ILIKE `Shenk%` (10 animals). |
| OI-0296 | Connector read tool `paddock_nutrient_deposition`: N / P / K deposited per paddock, same numbers as the Locations screen (assistants wrongly said it does not exist) | **PROPOSED / READY FOR BUILD on Orchestrator's slot call** 2026-12-10. Brief [CONNECTOR_PADDOCK_NUTRIENT_DEPOSITION_2026-12-10.md](session_briefs/CONNECTOR_PADDOCK_NUTRIENT_DEPOSITION_2026-12-10.md). One read-only named read in `gtho-mcp` wrapping `computeLocationMetrics` / `aggregatePeriodTotals` (calc ids `NPK-1`, `MAP-1`, `MAP-3`), parity-tested against the app. No SQL, no migration, no schema release; `gtho-mcp` redeploy is a Tim go-live card. DM production is not an app calc (only DM eaten is). Q1 and Q2 answered on card t2106s8426 (9:13 AM ET Dec 10): pasture DM eaten ships now, labelled eaten, and hay harvested (OI-0299) and forage growth (OI-0300) are specced as new work; Reports NPK fix queued (OI-0301). Built inside the OI-0297 consolidated round, PR-1 (brief [OI-0297_P2_P4_CONSOLIDATED_2026-12-10.md](session_briefs/OI-0297_P2_P4_CONSOLIDATED_2026-12-10.md) §3.1). |
| OI-0297 | All app calculations available to the assistant (Tim t2103u): exposure audit (5 of 66 exposed), calc catalog repair, registry/catalog/connector sync test, `calc_catalog` tool, Settings → Calculations screen (Tim t2105u) | **P1 DONE** (PR #699, `50278cb6`). **P2–P4 CONSOLIDATED — READY FOR BUILD as one round of two code PRs + one `gtho-mcp` redeploy card** 2026-12-10 (Tim t2154u 12:06 PM ET via Orchestrator: "should we consolidate the phases to be more effieicent?"; t2148u: not worth testing until the assistant can calculate from his data). Brief [OI-0297_P2_P4_CONSOLIDATED_2026-12-10.md](session_briefs/OI-0297_P2_P4_CONSOLIDATED_2026-12-10.md): **PR-1 NPK + feed** (new `paddock_nutrient_deposition`, `herd_intake`, `stored_feed_budget`; extend `event_feed_outlook` + NPK-5 and `paddock_readiness` + forage; FOR-6 equation-text fix) → **PR-2 animals + cost + milk** (new `group_metrics`, `farm_costs`, `milk_summary`) → one redeploy card. Order: OI-0305 before PR-1; OI-0301 stays its own small PR beside the round; OI-0306 (incl. `paddock_imported_fertility`) stays after onboarding (Tim t2139u). New tools are connector-only (not on the onboarding surface). Brief [CALCS_AVAILABLE_TO_ASSISTANT_2026-12-10.md](session_briefs/CALCS_AVAILABLE_TO_ASSISTANT_2026-12-10.md). Folds OI-0296 (P2), OI-0144, OI-0020; parks EST-1 (OI-0070). Tim Q1 (screen visibility) **answered** card t2106s8426, 9:13 AM ET Dec 10: every farm member. Locked 2026-12-23 against `47353236` (refresh note: registry 69 ids, 56 planned; 14 named reads after the round).  **P2–P4 built; awaiting one `gtho-mcp` redeploy card.** |
| OI-0298 | Richer event audit linked to the calcs each event feeds, so an expert can verify inputs and results (Tim t2105u: "No now") | **FUTURE — not built, not scheduled** 2026-12-10. |
| OI-0299 | Hay harvested per field (new calc + assistant read) | **MERGED (PR #789, `ca9b9ba1`) — live on `gtho-mcp` v32** (deployed from `be4d3846`, PR #790 hotfix, 4:23:11 AM ET Dec 24, 2026; v31 from `ca9b9ba1` failed to boot with HTTP 503 `BOOT_ERROR`). Locked brief `session_briefs/OI-0299_HAY_HARVESTED_LOCKED_2026-12-23.md` (PR #789 F5). Earlier status: BUILT 2026-12-24 — awaiting merge & bundled `gtho-mcp` redeploy with OI-0300 phase A (LOCKED 2026-12-23; Tim card t2641s10410 7:02 PM ET: per field per season with cuttings listed; as harvested with DM beside it; on its own). Brief `session_briefs/OI-0299_HAY_HARVESTED_LOCKED_2026-12-23.md`. `FOR-9`, Reports → Hay harvested tab, connector read `hay_harvested_by_field` (`TOOL_VERSION` `'16'`). |
| OI-0300 | Forage growth / DM production per paddock (new calc + assistant read), phased: **A** lagged NPK → pasture DM eaten view, **B** default NPK % for untested feed types (OI-0304, recast), **C** true growth measurement. Intake-based hay-nutrient credit: deferred | **PHASE A BUILT (6b: FOR-7, FOR-8, `paddock_fertility_response`, Reports Response tab; `gtho-mcp` redeploy bundled with OI-0299); phase B (OI-0304) live; phase C parked** 2026-12-24. Tim card t2106s8426 Q2, 9:13 AM ET: "Also spec hay harvested and forage growth as new work"; t2125u / t2126u (bale-grazed G-4 should grow more grass; look at NPK from the prior 12 months vs DM produced in a season); t2133u 11:21 AM ET (defaults when no forage test; hay-excretion credit not worth it). Brief [OI-0300_LAGGED_NPK_PRODUCTION_2026-12-10.md](session_briefs/OI-0300_LAGGED_NPK_PRODUCTION_2026-12-10.md). Phase A runs on existing data (`FOR-7`, `FOR-8`, connector `paddock_fertility_response`), proxy = pasture DM eaten with stored feed subtracted, flagged when moves are not forage-driven or hay is unrecorded; anchor = Design default A (12 months back from each paddock's first grazing day). |
| OI-0303 | Guided setup learning loop: capture per-setup signals and draft driver improvements from real usage, Tim approves each change on a card (needs the run-time driver, PR C, first) | **FUTURE — not built, not scheduled** 2026-12-10. Tim t2123u; card t2124s8505 Q2 A, Q4 B. Disclosure wording approved (Tim card t2129s8526 Q-G1 A); the disclosure prerequisite clears once the notice ships. ZDR must be confirmed before outside farms' conversations are read. Brief: ONBOARDING_PR_D §18.6; driver: GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md. |
| OI-0313 | #437 PR D Phase 2: file and document import in the guided setup chat (animal lists, hay and feed records, any list or file: CSV/XLSX, PDF, photos and scans). Already a locked requirement, not a new request: Tim t2066u (2026-12-06 3:57 PM ET, "scanning documents that have animals or hay records"), placed in Phase 2 by the locked PR D plan. Re-raised by Tim t2202u, t2207u/t2208u (2026-12-10) | **SPEC LOCKED — READY FOR BUILD (D3a, D3b, D3c, including the upload button)** 2026-12-12 ~10:05 PM ET (GTHO Design; docs only). Tim answered card t2250s8958 at 9:52 PM ET Dec 12: **Q-U1 A** (the drafted upload notice, shown once and added to Settings) and **Q-U2 "A, and then B ASAP"** (D3a on today's Approve cards, then the editable draft table M1 / #565 as soon as possible). Design recommendation: order **D3a → D3-M1 (draft table) → D3b → D3c**, so D3b/D3c add photo pieces once, to the draft table; D3a seam rules in brief §13.2. D3-M1 needs its own Design spec first (brief §13.3). Earlier: SPEC'D, gated on Q-U1 and Q-U2 (~7:45 PM ET). Brief [PR_D_PHASE2_DOCUMENT_IMPORT_OI-0313_2026-12-12.md](session_briefs/PR_D_PHASE2_DOCUMENT_IMPORT_OI-0313_2026-12-12.md). Moved up by Tim (👍 on t2248s8948, 7:32 PM ET Dec 12): after OI-0315 and OI-0314, ahead of OI-0308. Three PRs: **D3a** storage foundation + CSV/XLSX parsed in the browser, mapping card, server row builder into `bulk_insert` cards (≤400 rows each), per-row leave-out, dedupe (Q-D5 A), migration **067** (M2: private bucket `onboarding-documents`, owner-only, table `onboarding_files`), fn 0.7.0 / prompt 0.4.0; **D3b** photos read by a pinned vision model (Q-E7 A), cell confidence, fn 0.8.0 / prompt 0.5.0; **D3c** PDFs as page images, fn 0.9.0 / prompt 0.6.0. Locked in the brief with citations: formats and caps (§9 item 7, Q-E7 A), storage and 30-day retention (Q-E6 A), owner-only (§9 item 1), separate upload allowlist that stays a UUID list until M3 undo (G7) *(superseded 2026-12-13 2:38 PM ET, Tim t2293u: lists set to `*`; brief §14.2)*, uploads for any farm other than Tim's wait for ZDR confirmation (§17.7 Q-X1) and the cost check *(superseded by the same decision)*, driver terms review for the new tools. Deferred: history/event data from files, dam/sire links, forage-test PDFs, map geometry, undo (Phase 3), the accuracy bar (Design after the first D3b fixture run). Both gates are now answered (above). Go-live per PR is a Tim card (067 apply with verified backup, release 67, redeploy, driver publish, secrets). **D3a MERGED BUT HELD** in [PR #727](https://git.sarnford.com/Homelab/GTHO-v2/pulls/727) at `a4046eab` (merged 4:29 AM ET, 2026-12-13; live stamp `b2026-12-13.0939-a4046ea`; Design PASS comment 4467). Schema ceiling stays **66**, held **[67]**, so uploads are still off for users. **Waiting on a Tim card** for a verified backup, the apply of migration 067, and the separate release PR (ceiling 67, held []). The other go-live steps (redeploy `gtho-onboarding` 0.7.0, driver 0.4.0, upload env keys, sweep dry run) are on the same card path (brief §9). Next in the upload order: **D3-M1** (editable draft table, #565 M1), whose Design spec is not written yet (brief §13.3). Follow-ups filed: OI-0318 (plain labels), OI-0319 (plan write-once), OI-0320 (`freezePlan` quadratic). Post-merge rulings: brief §14.1. **D3a RELEASED** in [PR #731](https://git.sarnford.com/Homelab/GTHO-v2/pulls/731) at `54a8bcb6` (3:26 PM ET, 2026-12-13): 067 applied 9:09:47 AM ET, ceiling **67**, held `[]`. Pending: redeploys of `gtho-onboarding` and `gtho-mcp` at 67 (Tim card t2277s9080), then driver 0.4.1. Released details: brief §14.3. **Access (Tim t2293u, 2:38 PM ET Dec 13):** guided setup moves to all new farms and the access lists are dropped; Build sets `GUIDED_USERS`, `OPERATIONS` and `UPLOAD_OPERATIONS` to `*`. Tim knowingly dropped the undo gate. D3b photo uploads must not ship until the cost-per-photo gate (brief §4.11) is decided, because they would ride the same `*` list. The friend allowlist item is superseded (brief §14.2). Earlier: D3a in build (started 2026-12-13 on main `7683e402`); the Build Q&A is ruled in brief §14. |
| OI-0316 | Undefined colour tokens and pre-existing below-AA pairs (OI-0315 follow-up) | **OPEN — NEEDS A TIM DECISION ON COLOURS; not queued for build** 2026-12-12. `--color-green` (`src/features/amendments/npk-prices.js:89`) and `--green-base` / `--green-dark` / `--green-light` (`past-block.js` `renderStripBands`) are used but never defined; defining them changes light mode, so Tim picks the colours and the PR needs before/after screenshots. Also the pre-existing below-AA pairs left on the guard allowlists (for example `.past-block--linked`, white on `#97c459` in light, 2.03:1) and narrowing the G3 whole-file exemptions. See the OI-0316 section. |
| OI-0318 | Plain labels on the guided setup upload mapping, row and preview cards (today they show raw field names such as `tag_num`) | **LIVE** at `b2026-12-23.1658-2814ef6` (PR #779, `2814ef6d200692de9b3b2bc2d425c7b8fe9dd6ec`, FF-merged 11:48:35 AM ET; Pages run `51386270821` succeeded 11:58:14 AM ET) 2026-12-23. Mapping card and draft table headers use one shared plain-label helper. Client-only; no SQL. See the OI-0318 section. |
| OI-0319 | Make the frozen card plan on `onboarding_file_mappings.plan` write-once (owner can edit it by direct REST today) | **CLOSED: superseded by D3-M1 (068 released Dec 14, 2026).** Confirm writes `plan: null` and nothing a farmer sees reads `plan`. No SQL. Reopen if the D3a card path returns. See the OI-0319 section. |
| OI-0320 | `freezePlan` is quadratic at confirm (recomputes the card runs for each listed row) | **CLOSED: superseded by D3-M1 (068 released Dec 14, 2026).** `freezePlan` runs only on the D3a card path, which the draft replaced. No code change. Reopen if the D3a card path returns. See the OI-0320 section. |
| OI-0321 | Split groups with different head counts in the same paddock window: a group truly split across two places (for example the Corral Bull Group, 3 head in the Corral event and 1 head in the D event, Mar 24 – Mar 27) | **OPEN — needs a Design spec** 2026-12-13 (OI-0308 #729 follow-up). Since #729 the cross-event rule counts the latest-joined window once, so the Corral Bull Group overlap counts once: Corral Mar 19–27 NPK 276.4 → **267.8 lb**, Corral full year 407.3 → **398.8 lb** (intended for #729). A genuinely split group, where different head counts are in different places at the same time, needs its own rule. See the OI-0321 section. |
| OI-0326 | Settings: a farm time zone control. Today `farmZone` returns `known: false` (flag `farm-timezone-not-set`) when `operations.timezone` is null or invalid and falls back to the device zone, and there is no Settings control to see or set the farm time zone. v1 imports default the time zone to `America/Chicago` (`src/data/v1-migration.js:174`) | **LOCKED 2026-12-23 — Option B** (Tim `t2640s10404`): full list of time zones, with a warning that past day counts will be recalculated. In build (Item #5b). |
| OI-0327 | Zone-unsafe tests: on main `c3ebe545`, a whole-suite run under TZ=Europe/Berlin fails 14 tests in 5 files (`feed-bars-measured-655`, `multi-paddock-forage`, `rotation-calendar`, `dmi-chart-context`, `oi-0254-timeline-canvas`), and TZ=Australia/Sydney fails 20 tests in 10 files. Make these tests zone-safe | **DONE — LIVE at `b2026-12-23.1732-a516eb0` (PR #780, `a516eb04`, branch `fix/oi-0327-0228-tz-tests-ui-ids-r1`), merged Dec 23, 2026, 12:21 PM ET** (2026-12-23). Tests only; no SQL. Three UTC+14 (`Pacific/Kiritimati`) failures are unchanged app bugs, tracked as OI-0360: the lactation example's noon-UTC birth, and a birth stored as noon UTC so the dam reads dry on that calendar day in UTC+14. |
| OI-0360 | UTC+14 noon-Z day shift: a calving stored as `<birthDate>T12:00:00Z` (`calving-sync.js`) or a noon-UTC `calvedAt` reads as the next calendar day in `Pacific/Kiritimati` (UTC+14), so lactation `since` moves +1 day | **BUILT in this PR — awaiting merge and the later redeploy card** (2026-12-30). A `calvedAt` at exactly noon UTC reads as its UTC date in every zone. Earlier: **OPEN — P3 follow-up** 2026-12-23 (Design option (a), 11:19 AM ET). Three `Pacific/Kiritimati` failures in `calc-examples.test.js` (`ANI-LAC`), `oi-0293-lactation.test.js` and `oi-0353-herd-field-workflow.test.js`. App behavior, not a test problem; OI-0327 leaves them honest (no `TZ` pin, no skip). Needs a Design decision before any `src/` change. |
| OI-0361 | Field Mode still shows `A-` plus a short id for an animal with no tag | **OPEN — non-blocking follow-up** 2026-12-23 (Design, 11:19 AM ET). `src/features/field-mode/index.js` lines 395 and 429 use ```animal.tagNum || `A-${animal.id.slice(0, 5)}```. Out of scope for OI-0228. |
| OI-0362 | Mobile Member Management layout and plain role badges | **LIVE at `b2026-12-23.1833-7dc31bf`** (PR #781, `7dc31bf3`, branch `feat/oi-0362-mobile-member-mgmt-r1`) 2026-12-23. At 699px and narrower, each member row stacks the person above the buttons, scoped to the Member Management sheet. At 700px and wider the row stays side by side. Role badges read Owner, Admin and Team Member. The you, pending and DEV chips are unchanged. Client-only: no migration, no schema bump, no edge redeploy. See the OI-0362 section. |
| OI-0363 | 100% stored feed (no_pasture) stay treated as mixed — Home card badge, Move wizard empty close observation, Move Step 3 hint | **LIVE at `b2026-12-23.2059-53994ce`** (PR #783, `53994ce5`, branch `fix/oi-0363-no-pasture-badge-hint`, Design PASS `#4843`, Forgejo FF-merge Dec 23, 2026, 3:51:12 PM ET; Pages run `51435298847` succeeded 3:59:42 PM ET) 2026-12-23. Tim `t2609u` (Dec 23, 2026, 2:02 PM ET) reported a bale-graze stay treated as mixed. Decision `t2612s10306` (Dec 23, 2026, 2:11 PM ET) Option A: fix the Home card badge, skip the empty close observation, and show the previous-stay hint on any land destination with the checkbox left unticked. Client-only. See the OI-0363 section. |
| OI-0364 | Next season does not move forward on farms with gaps between seasons | **CLOSED — fixed in this PR, awaiting merge** 2026-12-30. Found in #861 review `#5329`, present before #861. The shared `stepHayHarvestedSeason` builds Next from the farm's configured start month and day in the following year, so Next reaches the next defined season on Hay harvested and the seven reports that use the shared period bar. The Response tab is unchanged. The #861 one-year fallback in the outside-season count is replaced by that step, which also counts the Feb 29 gap correctly. Hay harvested shows "Latest season: Next season is not available yet." under a disabled Next. Adds a connector parity test for `outside_season_rows` and replaces the always-passing nutrient assertion. No migration. `TOOL_VERSION` stays `'16'`. A later redeploy of `gtho-mcp` and `gtho-onboarding` is a Tim card. See the OI-0364 section. |
| OI-0365 | Move Feed Transfer ignores a feed check later than noon on the move day when the move time is blank, and asks for a choice on settled lines | **CLOSED — fixed in this PR, awaiting merge** 2026-12-31. Move date and time default to the farm-local moment Move opens and stay editable. Feed Transfer, the Save check and the close reading use the shown time; a blank time on today counts as now, and a blank time on a past day stays noon. Lines settled by a feed check that day are read-only and write nothing. If every line is settled, the step says "All feed settled by today's feed check — nothing to transfer." A backdated move keeps the as-of-time result and notes a later check. The hint says "In the paddock at the move time". R8–R12 link Date Out/Time Out with Start Date/Start Time both ways and reject a mismatch on Save. R13 (Tim t2857u, Design ask-fukx63) keeps every entered Move value across Back and Next. Seven earlier prod gap or overlap moves are a separate review and are not changed here. No migration. No redeploy. See the OI-0365 section. |
| OI-0366 | Move Feed Transfer forces leftover feed to be all moved or all residual; record residual and moved separately | **CLOSED — fixed in this PR, awaiting merge** 2026-12-31. Each open Feed Transfer line shows the read-only in-paddock amount and two blank inputs, Left as residual and Moved to new paddock, plus Eaten since last check. Both blank blocks Save; one blank counts as 0. Residual plus moved above the in-paddock amount blocks Save. The close reading stores residual plus moved, and only the moved amount is transferred. Fertility residual credit subtracts feed carried out right after the close. #863 settled lines, linked times, and Back/Next stay. No migration. A later redeploy of `gtho-mcp` and `gtho-onboarding` is a Tim card, because both bundle `hay-credit.js`, and does not block merge. |
| OI-0367 | Derived lactating field on MCP animal reads (Catalog 63 follow-up) | **CLOSED — fixed in this PR, awaiting merge** 2027-01-01. See [OI-0367](#oi-0367--derived-lactating-field-on-mcp-animal-reads-catalog-63-follow-up). |
| OI-0368 | Farm Assistant recent-intake rate is inflated by a very short interval between feed readings | **CLOSED — fixed in this PR, awaiting merge** 2027-01-01. See [OI-0368](#oi-0368--farm-assistant-recent-intake-rate-is-inflated-by-a-very-short-interval-between-feed-readings). |
| OI-0369 | Event observations are stamped with save time instead of paddock window time | **CLOSED for forward fix — fixed in this PR, awaiting merge** 2027-01-01; retroactive correction separate. See [OI-0369](#oi-0369--event-observations-are-stamped-with-save-time-instead-of-paddock-window-time). |
| OI-0294 | Dated bulk-lot head-count history so past DMI uses that day's lot size (follow-up from #612) | **QUEUED, after #612 Part 2** 2026-12-04 8:24 PM ET. Tim **t2008s8015**: "Q1 A: yes, dated lactation entries; head-count history later." Today `animalHeadCount` uses the current `bulk_head_count` for every past day. Part 2 (OI-0293) only logs lactating cohorts and still caps at today's lot size. This follow-up adds dated total-head (and likely weight) history for a bulk lot so past DMI-8 demand uses the lot size from that day, including when heads are sold or added and when the lot is dry. Male and female stay separate lots; group memberships already have dates. Not in the Part 2 PR. Forgejo issue to be opened by Git Bridge. Refs #612. |
| OI-0272 | Timeline horizontal slider (top + bottom) | **DEFERRED — not built** 2026-11-23 7:25 AM ET (Tim, via Orchestrator, card **t1349s5273**: tried #158 live, “Much better!”; slider dropped for now). From **t1328u** (7:05 AM ET, on `d07bb1f` before #158). The OI-0266 single scroller (#158, `dbce180`) resolved the jumpiness. Proposal + options (Sp/St/Sx/Sd; rec Sp1+St1+Sx0+Sd1) kept for reference. Not in the build order. [brief](session_briefs/LOCATIONS_FOLLOWUP_PASS_2026-11-23.md) |

---

OI-0210 — Assistant entry across the whole app (schema-driven). Status: being scoped by Design with Tim, 2026-11-10; not ready for Build. Origin: Tim's 11:37–11:41 iPhone retest (a feed receipt misrouted into feeding; clarifying replies taken whole as names).

### OI-0221 — Stored forage budgeting and management

**Added:** 2026-11-16 | **Area:** v2-design / feed / planning | **Priority:** Tim's current priority (after OI-0220)

**Status:** **PROPOSED — awaiting Tim's approval. Build starts nothing until Tim approves the spec.** Proposal: [Stored forage budget, 2026-11-16](session_briefs/STORED_FORAGE_BUDGET_PROPOSAL_2026-11-16.md). **Depends on OI-0220 (done, PR #60), then OI-0222 (backfill) before slice 1.** Voice/OI-0215 not folded in.

**2026-11-23 — plan core split out as OI-0281 (now SPEC LOCKED, card t1387s5445, 12:13 PM ET):** Tim t1384u / t1385u (12:03–12:04 PM ET, via Orchestrator) asked for an expected stored-feed plan by month or day (e.g. full feed Oct 1 – Apr 1) with pasture counted as savings vs plan, to finish before OI-0280 integrates with it. That is this OI's §5/§6 budget core (E, F); it is opened as **OI-0281** so it can lock (Pg / Pq / Sv / Sh) and ship on its own. OI-0221 keeps slice 1 history, D4 forecast, D5 cost and the D8/D9 scorecard, which read the OI-0281 plan. OI-0281's lock answers this OI's E (date ranges + % of need or fixed amount per line) and F (plan is saved); OI-0221's own status is otherwise unchanged. Remaining OI-0221 slices follow OI-0278-S4 in the queue. [OI-0281 brief](session_briefs/STORED_FEED_BUDGET_2026-11-23.md).

**Run rate on the scorecard (Tim, 2026-11-17 6:28 AM ET, via Orchestrator):** "I would also like run rate on the view that's part of the larger feature as it's an important part of the 'grazing gamification'". Recorded as D8: the OI-0224 run-rate panel also appears on the budget scorecard, alongside budget, prior year and actual, as a grazing-gamification element — one shared calculation and component, not a second implementation (same pills 7/14/30/60, default 30; consumed; residual at close; bales, $ and lb DM; DMI actual vs forecast). **Decided N–S (Tim, 2026-11-17 6:39 AM ET, via Orchestrator):** "Accept Design's scorecard run-rate recommendations N–S" — N fed/day for budget, prior year and actual, consumed and residual beneath; O ≤ 95% green / 95–105% neutral / > 105% amber; P pills drive only the panel; Q waste % lower-is-better, not in the badge yet; R no new run-rate streaks or goals now; S one panel per screen. Landing: "Yes, land docs/run-rate-scorecard with these answers, no GitHub publish" (Forgejo only). OI-0221 stays PROPOSED.

**D10 — Configurable budget dates — APPROVED (Tim, 2026-11-17 9:18 AM ET, via Orchestrator; asked 9:04 AM ET):** "Also on the forecast module the start and end dates should be configurable. For this year I will probably use October 1st to September 30th as that is the data I have." Answers Q4–Q5 in [the OI-0225 brief](session_briefs/IMPLIED_PASTURE_DMI_2026-11-17.md) §2: Q4 yes — Oct 1 – Sep 30, this year Oct 1, 2026 – Sep 30, 2027 vs Oct 1, 2025 – Sep 30, 2026, and the default for new farms (amends D1's June 1 – May 31); every "May 31" in D4, K and §10 reads "the period end". Q5 "Yes but changeable from the settings (for defaults) and also allow viewing any period with date picker on form" — per-farm default period editable in Settings (DB, with the budget migration, 046 or later); a start/end picker on the budget/forecast form views any period (calc and display only; changes neither the default nor a locked budget); non-overlap applies only to saved budgets; prior year = the same dates one year earlier for the viewed period (N). Months clipped to the period with labelled partial edge months; pills unchanged (P), `periodStart` = the period start; a locked budget's dates change only by unlock → edit → re-lock. **Implied pasture DMI (OI-0225, DMI-9, APPROVED)** is the headline of this budget view (fed basis), in green when above 0. **OI-0221 as a whole stays PROPOSED (A–L open); only D10 is approved.** **2026-11-22:** the per-farm Settings default (Q5 start/end month-day) is opened as **OI-0247** so it can ship independently of still-PROPOSED slice 2; when slice 2 lands it **reuses that setting**, and does not invent a second farm default. OI-0247 apply still needs its own backup + Tim yes.

**Decided by Tim (2026-11-16, relayed by Orchestrator):** default period June 1 – May 31 (3:05 PM); budget runs on dry matter, not hay type, Peanut Hay classification left as is (3:05 PM); forecast (3:09 PM): show budgeted on-hand vs actual on-hand today, season result = actual on-hand DM − remaining budgeted DM need through May 31 with the taper; savings to date explains the variance and is never added to on-hand.

**Recommendation:** monthly history for any period; budget = projected DMI demand × editable monthly stored-feed share (taper), pre-filled from history; frozen stored budget; actual cost via CST-1; gamified Feed-screen card plus desktop chart/Reports; run-rate forecast as a second line; stale/missing on-hand degrades to a budget-only view with "Count your hay"; supplement days-on-hand with "Hay covers through <date>". **Decided 3:51–3:52 PM ET:** cost = each batch's recorded cost, $56/bale fallback for a batch with no cost, last season $45/bale; budget price at lock = weighted recorded $/DM of on-hand batches (editable); historical animal basis = cattle + sheep DMI by period, goats excluded. Fall 2026 batch costs verified (no missing cost). **Week of 11-12-26 at $8,499 = $56.66/bale confirmed correct by Tim (4:05–4:06 PM ET, via Orchestrator); flag closed, recorded cost is used.** Its `Bale` unit is handled by OI-0220. Questions A–M in the proposal.

**Data (read-only, aggregates):** feed entries 2026-04-09 → 2026-11-13 (34); no full prior season in v2: per Orchestrator's audit (re-checked read-only), the 102 "Dec–Mar" bales are Tim's v1 starting inventory (Oak Field 45, Tarped 40, Peanut 17, entered Mar 15, 2026, Peanut dated Dec 31 as a placeholder, imported as `purchase`); the Apr 14 import dropped 48 v1 deliveries (171.3 units, Mar 4 – Apr 13) and 35 check items and reset `remaining`; Tim's Nov 3 reconciles (−37/−40/−17 effective May 3, Alfalfa 93→15) absorbed them; winter 2025-26 was never in any app but Tim's notes (Oct 1 – Mar 28) cover it — recovered via OI-0222; season to date (Jun 1–Nov 13) ~29,400 kg DM, $6,734; on hand ~59,800 kg DM in 258 units, last count 2026-11-03; `remaining` (258, mixed square and round) vs located balances (179) disagree — Alfalfa (15) and the Grass batch with 64 left have no located balances (FA-01 drift, not repaired).

**Schema / CP-55/CP-56 impact:** slice 1 (history report) none. Slice 2 needs a stored budget (header + monthly rows), a new numbered migration after the already-applied 044 (stamp 45 or later), added to CP-55/CP-56 with a schema step; writing it needs this spec approved, applying it needs Tim's explicit yes at the time plus a backup. No SQL here.

**Origin:** Tim's request 2026-11-16 3:03–3:09 PM ET via Orchestrator.

---

### OI-0234 — One-time confirmed-bred May 1 backfill (2026)

**Added:** 2026-11-19 | **Area:** v2-build / animals / data | **Priority:** after OI-0232 migration apply

**Status:** **SPEC LOCKED (B1–B3).** [Brief](session_briefs/CONFIRMED_BRED_MAY1_BACKFILL_2026-11-19.md). **Prod data write** (not a migration): needs Tim's explicit yes plus a verified backup, **separate** from the OI-0232 migration yes. Depends on `animals.confirmed_bred_date` existing (OI-0232 applied first). Hand to Build for the write only after that apply.

**Why:** Tim, 2026-11-19 ~6:27 AM ET, via Orchestrator: set confirmed bred for cows that have not calved in 2026, dated May 1, instead of hand re-entry (supersedes OI-0232 Q3). Exceptions same morning: tag 31 → 2026-11-10; tag 65 excluded; Shenks excluded.

**Scope (locked; Build implements after Tim's yes):**
- Default write: `confirmed_bred = true`, `confirmed_bred_date = 2026-05-01` for active non-bulk females with `animal_classes.role = 'cow'` (**B1**) and no `animal_calving_records` row for that dam in calendar 2026 (**B3:** stillbirths count as calved → exclude).
- **B2:** leave animals that already have `confirmed_bred = true` alone (do not overwrite date).
- Tag field: `animals.tag_num`. Tag 31 uniqueness gate (exactly one active in the operation) then date `2026-11-10`. Tag 65 uniqueness gate then exclude (leave false / NULL).
- Shenks: current open memberships (`animal_group_memberships.date_left IS NULL`) in `groups` with `name` ILIKE `Shenk%` — exclude (prod: Shenk Cows 4 + Shenk Yearling Heifers 6 = 10; Shenk Culls archived with 0 current). Matched field `groups.name` only.
- Inactive (`active = false`) out. Dry-run SELECT-only with required report sections. Backup then write. Rollback = restore backup (preferred) or surgical UPDATE of dry-run ids with Tim's yes + backup.

**Locked answers (Tim, 2026-11-19 ~6:53 AM ET, via Orchestrator):** B1 cows only; B2 leave already-true alone; B3 stillbirth counts as calved.

**Schema / CP-55/CP-56 impact:** none new (uses OI-0232 column). Data change only after Tim's yes + backup.

**Related:** OI-0232, OI-0235, OI-0099, OI-0230.

**Origin:** Tim, 2026-11-19 ~6:27–6:29 AM ET and ~6:53 AM ET, via Orchestrator.

---

### OI-0316 — Undefined colour tokens and pre-existing below-AA pairs (OI-0315 follow-up)

**Added:** 2026-12-12 | **Area:** theme tokens / calendar past blocks / NPK prices / test guard | **Priority:** follow-up from the OI-0315 build and Design reviews of PR #720 (comments 4426 and 4429)

**Status:** **OPEN — NEEDS A TIM DECISION ON COLOURS. Not queued for build.** No build until Tim picks the colours. Client-only; no SQL, no migration.

**1. Undefined colour tokens** (allowlisted in the guard's G3 undefined-token list, `tests/unit/dark-mode-surfaces-guard.test.js`):
- `--color-green` at `src/features/amendments/npk-prices.js:89`: the current NPK price card sets `borderLeft: '3px solid var(--color-green)'`. The token is not defined, so the left border never draws, in either scheme.
- `--green-base`, `--green-dark` and `--green-light` in `src/features/events/rotation-calendar/past-block.js` `renderStripBands`: the non-stored strip band shades are these three tokens. They are not defined, so the bands render transparent, and an active strip-grazed past block shows no bands. (The stored-feed shades are defined tan tokens.)
- **Defining them would visibly change light mode** (a border and strip bands would appear where nothing shows today). So this needs a **Tim colour decision**: which colour each should be, or whether to leave them undrawn. The PR must include **before/after screenshots** in light and dark.

**2. Guard narrowing (Design review note N2):** the G3 raw-colour allowlist exempts whole files with `re: /./`: `src/features/events/rotation-calendar/past-block.js` and `src/ui/dmi-chart.js`. Narrow these to the specific tokens or lines when this OI lands, so a new raw `--color-*-light/-dark` use in those files is caught.

**3. Pre-existing below-AA pairs** (reported, not fixed in OI-0315):
- `.past-block--linked` (not stored-feed): white text on `#97c459` in light mode, **2.03:1** computed without its 0.8 opacity. Pre-existing; on the below-AA allowlist. **Proposed fix (for Tim to accept or change):** give the linked block a text colour that reads on `#97c459` in light (a dark ink), or darken the linked fill; keep dark mode as it is (white on `#374d1c`, 9.37:1). Before/after screenshots needed, because light mode changes.
- The other allowlisted below-AA pairs are listed in the guard test: the G4 `BRAND_FILLS` exemption (white text on the solid brand fills) and the `KNOWN_SUB_AA_PAIRS` list (amber cost text on neutral surfaces, and `--text3` hint text), plus the plain past block recorded as a known below-AA combo in the past-block cases. The OI-0315 brief §3 class E note already flagged white on `--green` (3.44:1) and white on `--amber` (3.72:1) as a separate light-mode item only if Tim wants it. Design lists them for Tim when the colour decision card goes out.

**Decision needed from Tim:** the colours for the undefined tokens, and whether to fix `.past-block--linked` and the other below-AA pairs. Design sends it as plain-language options with a recommended default.

**Related:** OI-0315, OI-0197.

### OI-0318 — Plain labels on the upload mapping, row and preview cards

**Added:** 2026-12-13 | **Area:** guided setup uploads (OI-0313 D3a) / card display | **Priority:** follow-up from the D3a review

**Status:** **LIVE** at `b2026-12-23.1658-2814ef6` (PR #779, `2814ef6d200692de9b3b2bc2d425c7b8fe9dd6ec`, FF-merged 11:48:35 AM ET; Pages run `51386270821` succeeded 11:58:14 AM ET) 2026-12-23. Design had accepted raw field names for D3a (brief [PR_D_PHASE2_DOCUMENT_IMPORT_OI-0313_2026-12-12.md](session_briefs/PR_D_PHASE2_DOCUMENT_IMPORT_OI-0313_2026-12-12.md) §14.1 ruling 29). Brief [OI-0318_0320_GUIDED_SETUP_POLISH_2026-12-23.md](session_briefs/OI-0318_0320_GUIDED_SETUP_POLISH_2026-12-23.md).

**Problem:** the mapping card showed raw field names ("Tag → `tag_num`", "Born → `birth_date`"). After D3-M1 the draft table headers showed the same raw names. Row cards and Approve cards were already plain from the card templates.

**Scope:** one shared `uploadFieldLabel` on the mapping card (columns, constants, examples) and the draft table headers. Client-only; no SQL, no migration. Merged as PR #779 and live.

**Related:** OI-0313.

### OI-0319 — Make the frozen card plan write-once

**Added:** 2026-12-13 | **Area:** guided setup uploads (OI-0313 D3a) / migration 067 `onboarding_file_mappings` | **Priority:** follow-up from the D3a re-review (NN1)

**Status:** **CLOSED: superseded by D3-M1 (068 released Dec 14, 2026).** No SQL change.

**Problem:** `onboarding_file_mappings.plan` is owner-writable by direct REST (owner RLS update). `planOf` checks only the shape. A farm owner editing their own plan could at most build cards over their own file's rows; `bulk_insert` still enforces 1–400 rows and validation, and Approve is still needed. Acceptable today.

**Why closed:** With the draft on, confirm never writes a plan (it writes `plan: null`), and nothing a farmer sees reads `plan`. `upload_mapping_confirm` returns `fillFromMapping` before `freezePlan` when the draft is released, and `fillFromMapping` sets `status: 'confirmed', plan: null`. The client shows the draft and returns. Row cards are only reached from `reply.cards`. `plan` is read only by `planOf`, used by `buildCard` and `upload_update_card`, and `upload_update_card` is sent only from a rendered row card. With the draft on, no row card is produced for mappings confirmed after Dec 14. An owner who writes `plan` by direct REST can at most make `upload_update_card` return an old-style row card to their own session. That card still needs Approve, and `bulk_insert` still validates. Nothing is saved without the farmer's Approve. This is the same owner-only risk the item already records, and it is now off the farmer's path. Mappings confirmed on the D3a path between Dec 13 and Dec 14 belong to sessions that have since ended or expired.

**Reopen** if a later change turns the D3a card path back on (draft off).

**Related:** OI-0313, D3-M1.

### OI-0320 — `freezePlan` is quadratic at confirm

**Added:** 2026-12-13 | **Area:** guided setup uploads (OI-0313 D3a) / `server/upload-files.js` | **Priority:** small follow-up from D3a re-review 2 (NN2)

**Status:** **CLOSED: superseded by D3-M1 (068 released Dec 14, 2026).** No code change.

**Problem:** `freezePlan` works out which card shows each already-in-GTHO or left-out row by calling `planRuns` again for each such row, so confirm is quadratic in the number of rows. At the current caps this is fine (the 1,000-row check was fine).

**Why closed:** `freezePlan` only runs on the D3a card path, which the draft path replaced. Confirm returns `fillFromMapping` before `freezePlan` when the draft is released, so the quadratic step never runs live.

**Reopen** if a later change turns the D3a card path back on (draft off).

**Related:** OI-0313.

### OI-0321 — Split groups with different head counts in the same paddock window

**Added:** 2026-12-13 | **Area:** Locations / event NPK / MAP-3 cross-event dedupe (`crossEventGroupDayKeep`) | **Priority:** follow-up from OI-0308 (#729)

**Status:** **OPEN — needs a Design spec.**

**Problem:** OI-0308 (b) counts one window per group per instant across events, and the latest-joined window wins. On Down East this makes the Corral Bull Group overlap count once, which is intended: Corral Mar 19–27 NPK 276.4 → 267.8 lb, Corral full year 407.3 → 398.8 lb. But the Bull Group is recorded with different head counts in the two events (3 head at 567 kg in the Corral event, 1 head at 771 kg in the D event). If a group is truly split across two places at once, counting only the latest-joined window drops the other part's head and weight.

**Scope:** decide the rule for a genuinely split group (for example count both parts by their own head count and weight, or ask the user), and how to tell a split from a stale overlap. Design spec first; no build before it.

**Related:** OI-0308, OI-0305 B.

### OI-0326 — Settings farm time zone control

**Added:** 2026-12-13 | **Area:** Settings / `operations.timezone` / time core | **Priority:** follow-up from OI-0309 A (#735)

**Status:** **LOCKED 2026-12-23 — Option B** (Tim `t2640s10404`): full list of time zones, with a warning that past day counts will be recalculated. In build (Item #5b).

**Follow-up (not in Item #5b):** `src/features/connector/server/farm-settings.js:60` tells the Farm Assistant that `timezone` is "not editable after sign-up". Once the Settings farm time zone control ships that guide text is wrong. It is a server file bundled into `gtho-mcp`, so fixing it needs a `gtho-mcp` redeploy; fold the copy update into the next planned `gtho-mcp` redeploy (the OI-0297 post-PR-2 one).

**Problem:** since OI-0309 A, every presence and day-count calculation uses the farm zone. `farmZone` (`src/calcs/primitives/time.js`) returns the device zone with `known: false` and the flag `farm-timezone-not-set` when `operations.timezone` is null or invalid. The farm time zone is set when a farm is created (bootstrap / onboarding), but Settings has no control to see or change it. v1 imports default the time zone to `America/Chicago` (`src/data/v1-migration.js:174`), which may not be the farm's zone.

**Scope:** a Design spec for a Settings control that shows and changes the farm time zone. Any farmer-facing choice goes to Tim as one plain-language question.

**Related:** OI-0309, OI-0327.

### OI-0327 — Make the zone-unsafe tests zone-safe

**Added:** 2026-12-13 | **Area:** tests | **Priority:** follow-up from the OI-0309 A review

**Status:** **DONE — LIVE at `b2026-12-23.1732-a516eb0` (PR #780, `a516eb04`, branch `fix/oi-0327-0228-tz-tests-ui-ids-r1`), merged Dec 23, 2026, 12:21 PM ET** (2026-12-23). Tests only; no SQL, no migration. The listed zone failures were fixture clocks and `toISOString().slice(0, 10)` reads of local midnights. Three failures remain in UTC+14 (`Pacific/Kiritimati`) and are app bugs, left unchanged and tracked as OI-0360 (Design option (a), Dec 23, 2026, 11:19 AM ET): `ANI-LAC` example `calvedAt` noon UTC versus `output.since` `2026-05-01` (`tests/unit/calc-examples.test.js` and the lactation registry example), and OI-0353 "lactating from that date" because calving is stored as `${birthDate}T12:00:00Z` and read as a local calendar day.

**Problem:** on main `c3ebe545`, a whole-suite run under TZ=Europe/Berlin fails 14 tests in 5 files: `feed-bars-measured-655`, `multi-paddock-forage`, `rotation-calendar`, `dmi-chart-context` and `oi-0254-timeline-canvas`. Under TZ=Australia/Sydney, 20 tests fail in 10 files. UTC and America/New_York pass.

**Scope:** make these tests zone-safe so whole-suite runs pass in any zone. Tests only; no SQL, no migration.

**Related:** OI-0309, OI-0326.

### OI-0360 — UTC+14 noon-Z calving / lactation day shift

**Added:** 2026-12-23 | **Area:** animals / lactation / tests | **Priority:** P3 follow-up (Design option (a), Dec 23, 2026, 11:19 AM ET)

**Status:** **BUILT — awaiting merge and the later redeploy card** (2026-12-30). `calvingDateOf` reads a `calvedAt` stored at exactly noon UTC as its UTC calendar date in every zone. The three Pacific/Kiritimati tests pass without edits. Earlier status: **OPEN — not started; needs a Design decision.** App behavior, not changed in PR 4a (OI-0327 + OI-0228).

**Problem:** in `Pacific/Kiritimati` (UTC+14), a time stored at noon UTC falls on the next local calendar day. Calving stores `${birthDate}T12:00:00Z` (`src/features/animals/calving-sync.js`), and the lactation examples use `calvedAt: '2026-05-01T12:00:00.000Z'`. Reading that instant as a local calendar day gives 2026-05-02, so lactation `since` moves +1 day and a dam can read dry on the birth date. Three tests fail only in that zone:
- `tests/unit/calc-examples.test.js` "ANI-LAC: example output matches the function"
- `tests/unit/oi-0293-lactation.test.js` "Lactation status registry example matches fn"
- `tests/unit/oi-0353-herd-field-workflow.test.js` "assigns two babies to one dam and she is lactating from that date"

**Scope:** OI-0327 keeps these three failures honest: no `TZ` pin and no skip. Any change to the noon-Z `calvedAt` / lactation `since` date handling in `src/` is a separate Design decision. Six of seven zones pass (UTC, America/New_York, America/Los_Angeles, Pacific/Honolulu, Europe/Berlin, Australia/Sydney).

**Related:** OI-0327, OI-0293, OI-0353.

### OI-0361 — Field Mode animal label falls back to `A-` plus a short id

**Added:** 2026-12-23 | **Area:** field-mode / ui | **Priority:** non-blocking follow-up (Design, Dec 23, 2026, 11:19 AM ET)

**Status:** **OPEN — not started.**

**Problem:** Field Mode still shows `A-` plus the first five characters of the animal id when an animal has no tag: `src/features/field-mode/index.js` line 395 (animal list) and line 429 (animal panel), ```animal.tagNum || `A-${animal.id.slice(0, 5)}``` (lines on `2814ef6d`).

**Scope:** out of scope for OI-0228 / PR 4a. Follow the OI-0228 rule (tag, then name, then EID, then "Unnamed") when scheduled.

**Related:** OI-0228.

### OI-0362 — Mobile Member Management layout and plain role badges

**Added:** 2026-12-23 | **Area:** settings / Member Management | **Priority:** phone layout fix (Tim t2605u)

**Status:** **LIVE at `b2026-12-23.1833-7dc31bf`** (PR #781, `7dc31bf3`, branch `feat/oi-0362-mobile-member-mgmt-r1`) 2026-12-23. Client-only. On a narrow screen (699px and below) each member row in the Member Management sheet stacks the person above the buttons, so the name, email and invite link are not squeezed to nothing. The new rules sit under `#member-mgmt-sheet-panel` inside `@media (max-width: 699px)`. At 700px and wider the row stays side by side. Role badges read Owner, Admin and Team Member at every width. The you, pending and DEV chips stay as they are. No migration, no schema bump, no edge redeploy, no auth, RLS, RPC or permission change. Brief: `session_briefs/MOBILE_USER_MANAGEMENT_2026-12-23.md`.

**Placement:** merged as PR #781 (`7dc31bf3`, branch `feat/oi-0362-mobile-member-mgmt-r1`) and live at `b2026-12-23.1833-7dc31bf`. The summary-table row sits right after the OI-0361 row, and this section sits right after the OI-0361 section.

### OI-0363 — 100% stored feed (no_pasture) stay treated as mixed — Home card badge, Move wizard empty close observation, Move Step 3 hint

**Added:** 2026-12-23 | **Area:** dashboard / Move wizard | **Priority:** Tim t2609u

**Status:** **LIVE at `b2026-12-23.2059-53994ce`** (PR #783, `53994ce5`, branch `fix/oi-0363-no-pasture-badge-hint`, Design PASS `#4843`, Forgejo FF-merge Dec 23, 2026, 3:51:12 PM ET; Pages run `51435298847` succeeded 3:59:42 PM ET) 2026-12-23. Client-only: no migration, no schema bump, no edge redeploy, no prod data write. Tim `t2609u` (Dec 23, 2026, 2:02 PM ET) reported a 100% stored feed stay on a land paddock treated as mixed, so closing it asked for pasture data. Decision `t2612s10306` (Dec 23, 2026, 2:11 PM ET) Option A: fix the Home card badge, skip the empty close observation, and show the previous-stay 100% stored hint on any land destination, with the checkbox left unticked. The Home badge says "stored feed & grazing" only when the event has stored feed and a grazing land window is open today (`openPws`, the same windows `landOpenPws` uses). A 100% stored land stay with stored feed reads "stored feed". The Move wizard still closes the window, and it skips the close observation only when that window is 100% stored and every value in the payload is empty. Move Step 3 shows one hint, "{names} was 100% stored feed. Tick to keep it for the new stay.", on a new land destination when the stay being left was 100% stored and the older self-owned hint is not already showing. The checkbox stays unticked. Brief: `session_briefs/OI-0363_NO_PASTURE_BADGE_HINT_CLOSE_OBS_2026-12-23.md`.

**Out of scope:** prior-window offers, sub-move empty close observations, confinement-window close observations in the Move wizard, the Close sheet, and any backfill of rows already written.

---

### OI-0364 — Next season does not move forward on farms with gaps between seasons

**Added:** 2026-12-30 | **Area:** Reports / Hay harvested / shared period bar | **Priority:** Design ask-nymapt, found in #861 review `#5329`

**Status:** **CLOSED — fixed in this PR, awaiting merge** (2026-12-30). Present before #861. On a farm whose season has a gap before the next season starts, the day after the viewed season still resolves to that same season, so **Next season ›** stayed put. The shared `stepHayHarvestedSeason` now moves Next to the season defined for the following year, using the farm's configured start month and day in that year. Previous is unchanged. This covers Hay harvested and the shared period bar used by Map data, Location report, DMI by animal, DMI by group, Stored feed inventory, Stored feed trace, and the Certifier audit packet. The Response tab is unchanged. Hay harvested still disables Next on the newest season, and now shows the visible line "Latest season: Next season is not available yet." under the stepper, linked with `aria-describedby`. The outside-season count uses the corrected Next instead of the #861 one-year fallback, so a Feb 29 start viewed in the season that begins on Feb 28 counts the gap harvests before the next leap-year start. The connector reports that corrected count; connector files are not edited and `TOOL_VERSION` stays `'16'`. Two #861 test follow-ups are included: the tool's `outside_season_rows` is checked against the helper, and the always-passing `? 0 : 0` nutrient assertion is replaced with the known storage-start values. No migration, no schema bump, no redeploy in this PR. A later redeploy of `gtho-mcp` and `gtho-onboarding` is a Tim card and does not block merge. Brief: `session_briefs/HAY_HARVESTED_GAP_SEASON_STEPPER_2026-12-30.md`.

---

### OI-0366 — Move Feed Transfer forces leftover feed to be all moved or all residual; record residual and moved separately

**Added:** 2026-12-31 | **Area:** Move wizard / Feed Transfer | **Priority:** Tim live bug, Design ask-ezouyv

**Status:** **CLOSED — fixed in this PR, awaiting merge** (2026-12-31). Each open line shows the read-only amount in the paddock at the move time, blank inputs Left as residual and Moved to new paddock, and a live Eaten since last check line. Both blank blocks Save. One blank counts as 0. Residual plus moved above the in-paddock amount blocks Save. Errors are text with an icon. Save writes the close reading as residual plus moved and transfers only the moved amount.

Fertility residual credit counts only what stayed after the close. Read-time only.

Follow-up: review the four past closes whose moved hay was credited as residual (Nov 16 E - 3, Apr 7 J1 - 2, Apr 7 E - 4, Apr 8 J1 - 1). Read only; any correction needs a verified backup and a Tim card.

No migration. A later redeploy of `gtho-mcp` and `gtho-onboarding` is a Tim card, because both bundle `hay-credit.js`, and does not block merge. Brief: session_briefs/MOVE_FEED_RESIDUAL_MOVED_SPLIT_2026-12-31.md.

### OI-0365 — Move Feed Transfer ignores a feed check later than noon on the move day when the move time is blank, and asks for a choice on settled lines

**Added:** 2026-12-31 | **Area:** Move wizard / Feed Transfer | **Priority:** Tim live bug, Design ask-2cg4o3

**Status:** **CLOSED — fixed in this PR, awaiting merge** (2026-12-31). The Move time started blank and a blank time was read as noon, so a feed check later that day was ignored and settled lines still asked for a choice. Move now fills the date and time with the farm-local moment Move opens. Both stay editable. Feed Transfer rebuilds when Step 3 opens and when the date or time changes. A line settled by a feed check that day is read-only, for example "Settled by feed check Dec 31, 3:40 PM — left as residual: 0.15 round bales", and writes nothing. If every line is settled, the step shows "All feed settled by today's feed check — nothing to transfer." Open lines still start on Move. The hint label is "In the paddock at the move time". A move backdated before a saved check keeps the as-of-time result and shows a plain-text note naming that later check.

R8–R12: Date Out/Time Out and Start Date/Start Time are linked both ways. Save rejects a new-location move when they differ, before any write, with "The end time and the new event's start time must be the same. Animals are always somewhere." Joining an existing event joins the moving groups at the move time and leaves that event's start unchanged.

R13 (Tim t2857u, Design ask-fukx63): every value entered in Move survives Back and Next. Returning to Close & Move keeps the date and time and the other fields, and rebuilds Feed Transfer from them.

Seven earlier prod moves with a gap or overlap are a separate review. This PR does not change prod data. No migration. No redeploy. Brief: `session_briefs/MOVE_FEED_TRANSFER_SETTLED_LINES_2026-12-31.md`.

---

### OI-0367 — Derived lactating field on MCP animal reads (Catalog 63 follow-up)

**Added:** 2027-01-01 | **Area:** Farm Assistant / `gtho-mcp` / animals | **Priority:** non-blocking connector follow-up (#441 Up next item 2)

**Status:** **CLOSED — fixed in this PR, awaiting merge.** Needs a redeploy of `gtho-mcp` and `gtho-onboarding`.

**Origin:** [CATALOG_63_LACTATION_PERIODS_2026-12-05.md](archive/session_briefs/CATALOG_63_LACTATION_PERIODS_2026-12-05.md) §10 (also §4): a derived `lactating` field on animal reads. The #612 brief [DRY_LACTATING_STATUS_612_2026-12-04.md](session_briefs/DRY_LACTATING_STATUS_612_2026-12-04.md) said #437 PR C would add one through `lactationStatusOn`; PR C did not, and Design was to file the follow-up.

**Current state (main `cc395aca`):** in `src/features/connector/server/tools.js`, `list` on `animals` returns stored columns in `result.rows` (with `next_cursor`), and `get` returns one stored row in `result.row`. Neither returns a `lactating` field. `group_metrics` already returns `lactation: { lactating, since, lactating_head, dry_head }` for each member it counts.

**Field and where it shows up**
- Add a read-only boolean `lactating` to every animals row returned by `list` (`result.rows[]`) and `get` (`result.row`). Do not change any existing column, filter, order, page or cursor.
- Add `lactating_heads` (integer or null) beside it, so a partly lactating bulk lot is clear: 1 or 0 for a non-bulk animal, and the derived lactating head count for a bulk lot.
- `describe` on `animals` (`src/features/connector/server/catalog.js`) lists both in a separate `derived_fields` array, each with type, plain meaning, `read_only: true`, the day used ("today in the farm's time zone") and registry id `ANI-LAC`. Keep `describe.columns`, `table-catalog.js` and the catalog version unchanged, because those describe stored columns.
- Add `list` and `get` to the `ANI-LAC` connector metadata in `src/calcs/lactation.js`, and keep `V2_CALCULATION_SPEC.md` §4.0 (`scripts/gen-calc-index.mjs`) and §4.4 and the matching connector `calc_ids` in sync.
- `gtho-onboarding` shares these `list`, `get` and `describe` handlers; after its redeploy it returns the same fields. Other tables, `animal_reproductive_evidence`, `group_metrics` and the app screens are unchanged.

**Derivation**
- Use one day for the whole call: today in the farm's `operations.timezone`, with the same farm-date and time-zone rules and UTC fallback as `farmFacts` in `src/features/connector/server/named-reads.js`, inside `withZone`. Do not add an `as_of` input to `list` or `get`; for another day the assistant keeps using `group_metrics`.
- **Individual animal:** registered `ANI-LAC` → `lactationStatusOn(animal, day, { calvingRecords, animals, animalClasses })` in `src/calcs/lactation.js`. True for a female from the latest calving on or before that day. The calving day comes from `calvingDateOf` (OI-0360): a `calvedAt` at exactly 12:00:00.000 UTC is that UTC calendar day in every zone; other instants are the farm-local day. False on and after `dried_off_date`. A non-dairy dam is also false on and after the day the last live same-day offspring was weaned; a sold or dead calf does not end lactation (`DEPARTED_OFFSPRING_COUNTS_AS_WEANED = false`). Dairy (`dairy_cattle`) ends only at dry-off. A stillbirth starts lactation for dairy only. Males, females with no calving on or before that day, and unknown sexes are false.
- **Bulk lot** (`is_bulk = true`): `lactationStatusOn` always returns dry for bulk lots, so use `lactatingHeadsOnLot(animal, day, periods)` from `animal_lactation_periods`: the sum of positive integer `head_count` for periods with `start_date ≤ day < end_date` (or no end), capped at the lot's current head count. `lactating` is true when that count is above zero, matching `group_metrics`. Male lots and lots without a covering period are false with 0 heads.
- Load the related rows once per call through the farm-scoped loader (`src/features/connector/server/read-rows.js`), never once per returned animal. Use all of the farm's visible animals as weaning context, not only the current page, because the offspring may be on another page. Skip the extra reads for an empty `list` page and for other tables.
- If a required related table is not offered or fails to load (including a farm below lactation-period schema 63, or the 10,000-row limit), return `null` for the affected row's two fields and add `lactation-status-not-included` to a result-level `unknown` array. Do not report false, and do not fail the whole animal read because of this derived data. A problem limited to lactation periods does not change individual animals' results.

**Acceptance criteria**
1. For the same farm and day, `list` and `get` return identical `lactating` values for every animal, and those values match `group_metrics` `lactation.lactating` for each animal `group_metrics` returns on that day.
2. A beef cow, ewe or doe with an unweaned live offspring is true on the birth day and false on the day before. She is false on the day her last same-day offspring is weaned, and remains true when only one of two is weaned or when the unweaned calf is sold or dies.
3. A dairy cow remains true after weaning her calf and is false on her `dried_off_date`. A dairy stillbirth starts lactation; a beef stillbirth does not.
4. With a `calvedAt` of `2026-05-01T12:00:00.000Z`, lactation starts on 2026-05-01 in UTC, America/New_York and Pacific/Kiritimati. When UTC and the farm are on different calendar dates, the farm's date decides.
5. A female lot of 10 with overlapping covering periods of 4 and 3 returns `lactating: true` and `lactating_heads: 7`; periods summing above 10 return 10; on the end date of its last period it returns false and 0. Males and females with no birth record return false and 0.
6. An offspring on a different `list` page still determines its dam's status. Another farm's calving, animals or lactation periods never affect the result. Unavailable related data returns null and the `unknown` flag.
7. `insert`, `update` and `bulk_insert` reject attempts to write `lactating` or `lactating_heads`, and nothing is stored. Filtering or ordering `list` by either remains a validation error; the assistant filters the returned rows itself.
8. Removing the two added fields from each returned row leaves exactly the previous response rows. Empty pages and non-animal reads make no additional reads. The calc registry, spec index and connector metadata stay in sync.

**Data and delivery:** compute on read. No SQL, migration, RLS change or prod data write. No impact on CP-55/CP-56: export and backup payloads do not gain a field. No What's new line (connector-only). Needs a code PR with the docs above, then a redeploy of `gtho-mcp` (`--no-verify-jwt`) and, for the shared handlers, `gtho-onboarding` (verify_jwt true), each under the usual Tim deploy card.

---

### OI-0369 — Event observations are stamped with save time instead of paddock window time

**Added:** 2027-01-01 | **Area:** Events / paddock observations / Farm Assistant | **Priority:** approved forward fix

**Status:** **CLOSED for the forward fix — fixed in this PR, awaiting merge.** Retroactive correction remains open as a separate item for Tim after go-live.

**Origin:** Tim, Jan 1, 2027, 7:33 PM ET: "Ok that definitely needs to be fixed so that events and their observations are in sync. That needs to be fixed going forward for sure. Can they be fixed in an orderly fashion retroactively?"

**Problem:** Move, Place, create-event, close, sub-move, strip and Edit Paddock Window saved new event observations with `observed_at` equal to save time. On Jan 1, 2027, 206 observations across 55 events on Tim's farm were outside their event or paddock window. This changes Farm Assistant forage forecasts, historical latest-observation reads and period pasture scores.

**Fix:** New opening observations use the linked paddock window's opening date and time; new closing observations use its closing date and time, in the farm time zone, with blank times treated as 12:00 noon. `created_at` remains the save time. Editing a window moves linked observations that matched its old boundary and leaves nonmatching ones unchanged. Connector writes follow the same rule. Trample breaks equal `observed_at` ties by latest `created_at`, as readiness does. Surveys and backup restore are unchanged.

**Follow-up:** Do not backfill old data in this PR. After the client and connector fixes are live and devices have reloaded, re-scan and present Tim a separate card.

---

### OI-0368 — Farm Assistant recent-intake rate is inflated by a very short interval between feed readings

**Added:** 2027-01-01 | **Area:** Farm Assistant / `gtho-mcp` / DMI-10 | **Priority:** non-blocking correctness follow-up

**Status:** **CLOSED — fixed in this PR, awaiting merge.** Needs a redeploy of `gtho-mcp` and `gtho-onboarding`.

**Problem:** DMI-10 `computeEventDmiActual` (`src/calcs/event-dmi-actual.js`) estimates recent intake between the last two feed checks (a close reading counts as a check), or from the event opening to the only check. It slices the event allocation to that span and divides hay by the elapsed days (`hayKgPerDay = hay / days`). `herd_intake` (`src/features/connector/server/herd-intake.js`) returns this as `actual_vs_target.actual_dm_kg_per_day`, and `measured_days`, `variance`, `display.actual_per_day` and `measured_runout_days` come from the same result. When a check is shortly before closing, the consumption recorded at close is treated as if it all happened in those few minutes.

**Example:** Tim's event `da54838f` on Apr 20, 2026. In the read-only dry run of the proposed historical time correction, the 2:52 PM feed check falls 8 minutes before the 3:00 PM close reading. Half a bale of consumption then falls into those 8 minutes, giving about **22,451 kg DM/day** (22,450.8), against a target of about 496 kg DM/day. Before that proposed correction the check was after the effective noon close and the estimate was hidden.

**Correct behavior:** DMI-10 should report a representative daily rate. The existing FED-7 feed-check plausibility check (`src/calcs/feed-check-plausibility.js`, `MIN_HOURS = 12`) already skips intervals shorter than 12 hours; use the same minimum here.
1. Measure the current window from its start to its end in real elapsed time, using the same timestamps and untimed defaults as today. If it is **12 hours or longer**, keep today's calculation unchanged, including the existing hidden states.
2. If it is **shorter than 12 hours** (including two readings at the same time, and a first check less than 12 hours after opening), fall back to the **event-level average**: take the same `eventDmiAllocation` and slice it from the event opening instant (`alloc.openMs`) through the latest reading, capped at the event close when the event is closed. Sum hay, need, pasture and days with the same row rules as today, and divide each total by the summed days. Include the consumption in the short final interval once. Do not average per-interval rates.
3. If the event-level window is also shorter than 12 hours, return no estimate (`show: false`, reason `interval_too_short`). If it has no known measured hay, keep `no_measured_days`. In both cases `herd_intake` returns `actual_dm_kg_per_day: null`. Never return Infinity, NaN or a rate based on less than 12 hours.
4. All fallback values use the fallback window: hay, target, percentages, pasture, hay-over amount, stored/grazing day counts, kind, amber flag, `windowStart` and `windowEnd`, `measured_days`, variance and the measured run-out projection. Keep run-out's starting point and residual at the latest check.
5. Add `actual_vs_target.basis` to event-scope `herd_intake`: `"latest_interval"`, `"event_average"` or `null` when there is no estimate. Update the `herd_intake` description (`src/features/connector/server/named-reads.js`), the DMI-10 registry entry in `src/calcs/event-dmi-actual.js` and `V2_CALCULATION_SPEC.md` §4.2. The calculated value is registry id **DMI-10**, read through MCP `herd_intake`.
6. The Home event card (`src/features/dashboard/index.js`) and the measured run-out line (`src/features/events/measured-runout-line.js`) use the same function and get the same values, so the app and Farm Assistant agree.

**Acceptance criteria**
1. A fixture matching event `da54838f` (2:52 PM check, 3:00 PM close on Apr 20, 2026, with earlier measured intake) returns the event-level average with basis `event_average`, not about 22,451 kg DM/day. Example: if the whole event has 1,000 kg DM of allocated hay eaten over 2 measured days, the result is 500 kg DM/day, whatever share was recorded in the last 8 minutes.
2. An interval of exactly 12 hours, and of 24 hours, returns the previous values with basis `latest_interval`. An interval of 11 hours 59 minutes uses the fallback.
3. A zero-length interval (two readings at the same time) and a single first check 30 minutes after opening both use the fallback when the event itself is at least 12 hours long. An event that opens and closes within 8 minutes returns no estimate.
4. Across the spring and autumn daylight-saving changes, the 12-hour test uses real elapsed time, with the same result when the process runs in UTC and in America/New_York.
5. Fallback variance and measured run-out use the fallback values. Total hay eaten, DMI-8 bars, `herd_intake` stored-feed totals, NPK, inventory and `feed_days_left` are unchanged.
6. Existing cases with no check or no stored feed stay hidden with their current reasons. When the latest interval is long enough, output other than the new `basis` field is unchanged.

**Data and delivery:** compute on read; no SQL, migration, RLS change or prod data write, and no impact on CP-55/CP-56. Needs a **code PR** (including unit tests, the DMI-10 docs, and a plain-language What's new line because the Home card can show a different rate) and then a **`gtho-mcp` redeploy** (`--no-verify-jwt`, Tim deploy card). On current main, DMI-10 is also bundled by `gtho-onboarding`, but `herd_intake` is connector-only; recheck the import graph in the code PR.

---

### OI-0303 — Guided setup learning loop: improve the setup driver from real setups (future)

**Added:** 2026-12-10 | **Area:** #437 PR D guided setup / prompt driver / privacy | **Priority:** Tim t2123u, via Orchestrator

**Status:** **FUTURE — not built, not scheduled.** Needs PR C (run-time driver, [`GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md`](session_briefs/GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md)) first and, for outside farms' conversation text, **ZDR on and confirmed** (§17.7 Q-X1). **Disclosure prerequisite:** Tim answered **Q-G1 A** (card t2129s8526, 2026-12-10 11:08 AM ET, "Yes, use Design's wording (recommended)"); the wording in [`ONBOARDING_PR_D_2026-12-06.md`](session_briefs/ONBOARDING_PR_D_2026-12-06.md) §17.4 and §18.7 is approved. **Q-G1 A clears the disclosure prerequisite once the notice ships** in the app (PR A builds the notice slot); until then the loop still does not read another farm's conversation. A spec pass by Design is still owed before Build starts; this entry is the scope and the rules already decided.

**Tim (t2123u, Dec 10, 10:52 AM ET):** "Would also be good to be able tro learn from each setup that come sthrough and improve teh process based on actual usage. (and build that concept in to the MD file with some sort of check with me when it wants to make a change". **Card t2124s8505:** Q2 A (every change comes to Tim on a card showing what and why), Q4 B (outside farms' **full** setup conversations may feed the loop, with a plain disclosure shown up front).

**What it does:** after each guided setup, capture what happened; every week (to start) draft **proposed edits to the setup driver** (the prompt and skills under `bots/templates/gtho-onboarding/`) **with evidence**; Tim approves or declines each proposal on a card; nothing is published without his yes (PR C's card-then-publish path is the only way a driver changes). The assistant itself never edits anything (`INSTRUCTIONS.md` §8, prompt v0.2.0).

**Per-session structured signals (derived from data GTHO already keeps; no new table needed to start):**
- sections kept (Keep current), changed by an approved preview, or skipped; record steps done or skipped ("Skip, none to add");
- time spent per step (first farmer message about an item to its answered or skipped state);
- where the session stopped: the last item touched, and how it ended (End, expiry, Leave for now, Finish);
- retries and errors: tool refusals and error counts in the `tool` turns, paused codes (`tool_rounds_exhausted`, `output_budget_exhausted`, `context_budget_exhausted`), limit refusals, previews the farmer never approved;
- question topics: what farmers asked about or got stuck on, and every `report_gap` and `file_feedback`.
Sources: `operation_setup_items`, `onboarding_sessions`, `assistant_transcript_turns` (tool summaries), `assistant_billing_usage`, `connector_gaps`, `connector_writes`.

**Conversations (Q4 B):** outside farms' **full** setup conversations may feed the loop, with an up-front disclosure. Brief §3.2 / §119 ("no use of farm conversations or documents to train anything without a separate Tim decision") is **satisfied by card t2124s8505 Q4 B for improving the prompt text only**. There is **still no fine-tuning or model training**, by GTHO or the provider.

**Privacy and storage (decided shape; details at spec time):**
- **What is stored, and where.** Transcripts stay where they are: GTHO's own database, `assistant_conversations` / `assistant_transcript_turns`, **owner-only** (065, brief §12). The loop reads them **only through a scheduled, GTHO-owned, service-role job** (never by a person browsing, never by the model), which records each run (when, how many sessions) in its own run record. Output is a **de-identified digest**: counts and short excerpts with the farm, operation and person names removed (Design recommends replacing them with neutral labels before any excerpt is kept). Digests live in a private bucket, owner-only to the service role, kept for a bounded period (proposed 12 months; Tim to confirm at spec time). Raw conversation text is **not copied** into the digest beyond short excerpts used as evidence.
- **Retention.** Setup conversations have **no automatic deletion today** (§17.2, "Not found"). A transcript retention rule is a lifecycle decision that should be made before the loop reads outside farms at volume; it is not decided here.
- **ZDR covers only the provider's side.** It stops the AI service keeping the text; GTHO's own copies stay as above. Under the provider's terms, personal data may go only through ZDR (§17.3 F5), so **any model call on outside farms' conversation text** runs only on the ZDR-enabled team and key, with `store: false`, after Q-X1 is on and confirmed. Until then the loop uses structured signals and Tim's own farm's conversations only.
- **Who reads text.** If the drafting uses the Grok API on transcripts, that is **another provider call**, covered by the same terms and the same ZDR state as the setup chat. A Grok Bot agent (Design, Orchestrator) reading raw transcripts would **not** be on that ZDR team, so those agents read the de-identified digest only.
- **Farm-facing disclosure.** The §17.4 notices as first approved did not cover this and one sentence in the longer paragraph would have become untrue. **Tim approved the §18.7 replacement wording (card t2129s8526, Q-G1 A, 2026-12-10 11:08 AM ET), and it is now in §17.4 and the Terms draft §3 and §4.** **Do not read another farm's conversation until the approved notice is live in the app.** Tim answered Q-G1 A (card t2129s8526, 2026-12-10 11:08 AM ET), so the wording is settled; the remaining condition is that the notice ships.

**Proposal cadence and the card:** weekly to start, only when there is something to propose. A proposal is a plain-words summary, the evidence (counts, a few de-identified excerpts), the exact diff of the driver, the risk and the rollback target. It goes to Tim as a card through Orchestrator. A yes authorises landing that diff and publishing it (PR C). Declined proposals are recorded with the reason so they are not re-proposed unchanged.

**Open for Tim at spec time (not needed now):** transcript retention; whether farms may opt out of the loop (Q4 B did not say); the digest retention period.

**Acceptance checks (to be turned into tests at spec time):** the job reads only the listed sources; a digest contains no email, id, farm name, operation name or person name; the job refuses to read outside farms while the approved notice is not live in the app or ZDR is unconfirmed (a configuration flag, off by default; Q-G1 itself is answered, card t2129s8526); a proposal cannot be published without a card id; nothing in the job can write to the driver bucket.

### OI-0300 — Forage growth / DM production per paddock (new work)

**Added:** 2026-12-10 | **Area:** forage calcs / Locations / connector | **Priority:** Tim card t2106s8426 Q2, 9:13 AM ET, via Orchestrator

**Status:** **PHASE A BUILT** 2026-12-24 (locked brief `/workspace/gtho-briefs/OI-0300_PHASE_A_LOCKED_2026-12-24.md`; `FOR-7`, `FOR-8`, additive `pastureAuds`, connector `paddock_fertility_response`, Reports Response tab; `gtho-mcp` redeploy bundled with OI-0299); **phase B (OI-0304, default NPK %) live** (Dec 14); **phase C parked**, not scheduled. Tim: "Also spec hay harvested and forage growth as new work".

**Phase split (2026-12-10, Tim t2125u / t2126u via Orchestrator):** Tim is bale grazing G-4 and expects more grass next year: "we would actually have to look at NPK from a prior period (The prior 12 months) as it relates to the DM produced from pasture during a given season"; "the time cows are on a given pasture correlates with how long it can support them from grass which would imply higher grass production." **A (lagged view, existing data only):** per paddock-season, NPK deposited in the 12 months before the paddock's first grazing day vs pasture DM eaten (stored feed subtracted) per acre and per AU-day, `production_index` against the farm median, validity flags (forage-driven moves unverifiable, hay-record gaps, supplementation share, too few days), optional pre/post readings; new calcs `FOR-7`, `FOR-8`; read tool `paddock_fertility_response` (Tim t2103u). **B:** default NPK % for untested feed types, OI-0304 (recast 2026-12-10 after Tim t2133u; the intake-based hay-nutrient credit is deferred). **C:** true growth (the open questions below stay open). Data caveat: no bale grazing recorded in winter 2025–26, so G-4 winter 2026–27 is the first baseline and the first readout is after the 2027 grazing season; one paddock is one comparison, not proof. Recording list for G-4 is in brief §7.

**Scope stub (not a spec, no formula):** today the app has no calc for forage grown; the only DM figure is pasture DM **eaten**, implied by mass balance (DMI side of `computeLocationMetrics`, MAP-1). A growth / production figure would likely use repeated forage readings in `paddock_observations` (`forage_height_cm`, `forage_cover_pct`, `residual_height_cm`, `observed_at`, open/close `type`, event or survey `source`), the forage type and density settings behind FOR-1 (height → DM), rest days between grazings from `event_paddock_windows`, paddock area (`locations.area_hectares`), and harvest rows (`harvest_event_fields`, OI-0299) as removed DM. Open questions for Tim: is "growth" the regrowth between a post-graze residual and the next pre-graze reading, or total season production (growth + hay cut + grazed)? How to turn height and cover into DM (which forage settings, which source)? What happens when a paddock has few or no readings (unknown vs estimate)? Should it be per acre? Should it be an assistant read under Tim's t2103u rule (yes, once built)?

### OI-0299 — Hay harvested per field (new work)

**Added:** 2026-12-10 | **Area:** harvest / feed calcs / connector | **Priority:** Tim card t2106s8426 Q2, 9:13 AM ET, via Orchestrator

**Status:** **MERGED (PR #789, `ca9b9ba1`) — live on `gtho-mcp` v32** (deployed from `be4d3846`, PR #790 hotfix, 4:23:11 AM ET Dec 24, 2026; v31 from `ca9b9ba1` failed to boot with HTTP 503 `BOOT_ERROR`). Locked brief `session_briefs/OI-0299_HAY_HARVESTED_LOCKED_2026-12-23.md` (PR #789 F5). Earlier status: BUILT 2026-12-24 — awaiting merge & bundled `gtho-mcp` redeploy with OI-0300 phase A (LOCKED 2026-12-23; Tim card t2641s10410, 7:02 PM ET: per field per season with cuttings listed; as harvested with DM beside it; on its own; brief `session_briefs/OI-0299_HAY_HARVESTED_LOCKED_2026-12-23.md`).


**Follow-ups (2026-12-30):** F1 gap-dated harvests are counted in `outsideSeasonRows` / `outside_season_rows` on the season just before the gap and shown as a text note. F4 shows the undated count in the same note. F3 sorts fields with no name last. F6 `dm_pct_source` on a weight-missing line works as intended, no change. `valueBatchQuantity` treats a missing DM % as unknown (`ok: false`) so the farm nutrient balance skips and counts it, never as 0. Brief `session_briefs/FOLLOWUPS_789_F1_OI0360_2026-12-30.md`.

**Scope stub (not a spec, no formula):** the Harvest screen (`src/features/harvest/`) records `harvest_events` (date) and `harvest_event_fields` (field `location_id`, `feed_type_id`, `quantity`, `weight_per_unit_kg`, `dm_pct`, `cutting_number`, linked `batch_id` into stored feed). A per-field harvested-DM figure would likely sum those rows per field and period, using the batch's conversion or nutritional profile (`batches`, `batch_nutritional_profiles`) when a row has no weight or DM %, and field area (`locations.area_hectares`) for per-acre. Open questions for Tim: per field total, per cutting, or per season? As-fed or DM? Which fallback when weight or DM % is missing (unknown vs batch conversion)? Is it part of a "DM removed" total with grazed pasture DM, or shown on its own? Should it be an assistant read (yes under t2103u, once built)? Answered t2641s10410: grouping A, units B, pairing A. Fallback = `valueHarvestRow` (Design). Assistant read = yes (t2103u).

### OI-0298 — Richer event audit linked to the calcs each event feeds (future)

**Added:** 2026-12-10 | **Area:** dev tools / event audit / calc registry | **Priority:** future (Tim t2105u, 8:00 AM ET, via Orchestrator)

**Status:** **FUTURE — not built, not scheduled.** Tim: "No now but we should also create more robust event audit capability that is connected to the relevant calcs so an expert can see events and the calculations to verify."

**Idea (not a spec):** from an event, an expert sees every registered calc that event feeds, with the actual inputs read, the intermediate values and the result, side by side with the Calculations screen entry (equation, source). Builds on the dev event audit (OI-0138, `src/features/dev-mode/audit.js`), the registry `screens` / `method` metadata added by OI-0297 P1, and the deferred per-calc `explain()` (OI-0142). Open questions for a later design session: who sees it (dev only vs advisors), whether it covers paddocks and periods as well as events, and whether it becomes a connector read. Nothing in OI-0297 P1–P4 should block it.

### OI-0297 — All app calculations available to the assistant: audit, catalog repair, sync test, Calculations screen

**Added:** 2026-12-10 | **Area:** calc registry / `gtho-mcp` connector / V2_CALCULATION_SPEC / Settings | **Priority:** Tim standing rule t2103u + t2105u, via Orchestrator

**Status:** **P1 DONE** (PR #699). **P2–P4 built; awaiting one `gtho-mcp` redeploy card** (PR-1 NPK + feed merged in PR #785; PR-2 animals + cost + milk built; OI-0297 marked DONE only after redeploy is verified).

**Rule (verbatim):** "All calculations done in the app should be available to the assistant. By feed I also mean dm from pasture and stored feed for livestock"

**Gap:** the connector exposes 5 of 66 registered calcs (`REC-1`, `FED-8`, `DMI-8`, `FOR-4`, `FED-6`); 11 calcs shown to farmers are not registered; the spec said 46 formulas and differed from the registry in 7 places (SUR-2/BRC-1, DMI-9, FOR-3, DMI-4, 4 missing animal entries, EST-1 never built); 30 registry `source` fields cite only the spec.

**Fix:** registry metadata shape with required `connector` field (single source of truth for the screen, the spec §4.0 generated index and `calc_catalog`); sync test `tests/unit/calc-catalog-sync.test.js`; register the 11; new named reads per phase; Settings → Tools → Calculations screen replacing the Reports "Calc reference" tab. Visibility: every farm member, not dev-gated (**answered** card t2106s8426 Q1, 9:13 AM ET Dec 10: "Every farm member, like the Reports calc tab today (recommended)"). Reports NPK fix queued as OI-0301 (card Q3); new-work specs OI-0299 / OI-0300 (card Q2).

**Follow-up (P1 review, 2026-12-10, PR #699):** `calc_catalog` ships on the MCP connector surface only, not the onboarding tool loop (`CONNECTOR_ONLY_TOOL_NAMES` in `tools.js`). Exposing it to onboarding later needs a change to Design's onboarding prompt template and a `gtho-onboarding` redeploy; not scheduled. Header counts corrected to 56 planned (5 folded). Spec §4.4 heading renamed to `ANI-LAC`. ANI-3 DST bug found in review logged as OI-0302.

**Brief:** `session_briefs/CALCS_AVAILABLE_TO_ASSISTANT_2026-12-10.md`.

### OI-0296 — Connector read tool: N / P / K deposited per paddock

**Added:** 2026-12-10 | **Area:** connector (`gtho-mcp` named reads) / NPK calcs | **Priority:** Orchestrator relay of Tim t2101u, 2026-12-10 ~7:48 AM ET

**Status:** **PROPOSED / READY FOR BUILD** on Orchestrator's slot call. D0, no SQL. **2026-12-10: folded into OI-0297 as Phase 2** (adds registered `LOC-1` / `LOC-2` for `computeLocationMetrics` / `aggregatePeriodTotals`, `NPK-6` bag equivalents); the tool contract in its brief is unchanged.

**Gap:** Farm Assistant told Tim GTHO has no tool for what grazing animals deposit and that the amendments, manure, soil test and N-P-K tables are empty. Tim: "Yes it does that's how we calculate NPK per pasture?!" The number is calculated on read (`computeLocationMetrics`, calc `NPK-1`) and never stored, so the generic table tools cannot see it.

**Fix:** one read-only named read `paddock_nutrient_deposition` (per-paddock and per-acre elemental N / P / K, plus implied pasture DM eaten, optional bale-grazed subset), the same function and rows as the Locations screen, with tool, `context` and `list_tables` text that says where deposition lives. Finding for Q2: the Reports NPK tab splits equally across an event's paddocks and differs from Locations. **Answered:** Tim queued the fix (card t2106s8426 Q3) → OI-0301.

**Brief:** `session_briefs/CONNECTOR_PADDOCK_NUTRIENT_DEPOSITION_2026-12-10.md`.


### OI-0294 — Dated bulk-lot head-count history

**Added:** 2026-12-04 | **Area:** animals / calcs (DMI-8 demand as-of-a-day) | **Priority:** after #612 Part 2

**Status:** **QUEUED, after #612 Part 2** 2026-12-04 8:24 PM ET. Tim **t2008s8015**, exact words: "Q1 A: yes, dated lactation entries; head-count history later." Forgejo issue to be opened by Git Bridge; use Refs #612 only.

**Gap:** `animalHeadCount` uses the current `bulk_head_count` for every past day. Part 2 (OI-0293) logs lactating cohorts and still caps lactating heads at today's lot size, so selling or adding ewes does not change past DMI. This item adds dated total-head (and likely weight) history for a bulk lot so any past day uses that day's lot size, including dry lots. Male and female stay separate lots; `animal_group_memberships` already has dates. Out of scope for the Part 2 PR.

**Brief (parent):** `session_briefs/DRY_LACTATING_STATUS_612_2026-12-04.md` §3 and §7.

### OI-0272 — Timeline horizontal slider (top + bottom)

**Status:** **DEFERRED — not built** 2026-11-23 7:25 AM ET (Tim, via Orchestrator, card **t1349s5273**). Opened from Tim **t1328u** (7:05 AM ET). Not in the build order.

**Why deferred:** Tim raised this while on `d07bb1f`, before #158. After trying #158 (OI-0266 single scroller, `dbce180`) live he said “Much better!” — the single scroller resolved the jumpiness he reported — and he dropped the slider for now.

**Proposal (reference only):** thin slider strips at the top (under the sticky date row) and bottom, both driving the one OI-0266 scroller; two-way sync (rAF-throttled, feedback-loop guard); thumb = visible fraction; track tap pages one viewport; hidden when everything fits; re-measures via the existing ResizeObserver; iPhone ≥44px target with `touch-action`; accessible keyboard slider; position not persisted.

**Options (not locked):** Sp1 top+bottom / Sp2 bottom / Sp3 top; St1 plain / St2 + date label; Sx0 none / Sx1 Today / Sx2 Today + arrows; Sd1 phone+Mac / Sd2 Mac and wide. Design rec was **Sp1+St1+Sx0+Sd1**.

**Related:** OI-0266.

**Parent / base:** Forgejo `origin/main` `dbce180483cea9c3484a8e3c0473c3c702b35a2d` (#158 / OI-0266 live, stamp `b2026-11-23.1219-dbce180`). Docs tip `docs/oi-0269-0276-followups`. **D0** = no SQL / no migration / no RLS / no data write.

**Brief:** [LOCATIONS_FOLLOWUP_PASS_2026-11-23.md](session_briefs/LOCATIONS_FOLLOWUP_PASS_2026-11-23.md)


### OI-0231 — Docs map, PR docs rule and monthly docs drift check

**Added:** 2026-11-18 | **Area:** process / docs | **Priority:** now (rule); CI check after OI-0230 PR 1

**Status:** **APPROVED (Tim, 2026-11-18 1:09 PM ET, via Orchestrator: "Yes").** (a) map created; (b) rule added to `AGENTS.md`; (c) Orchestrator check recorded; (d) monthly drift check recorded (the routine is set up by Orchestrator). **Open:** the CI check (Build task below). **First cleanup done in this commit:** the stale sync chapters under OI-0230 (V2_APP_ARCHITECTURE §4.2, §4.6, §5.1, §5.2, §5.4; V2_INFRASTRUCTURE §3.5, §3.6, §4.1, §9; V2_UX_FLOWS §20.3, §20.5; V2_DESIGN_SYSTEM §4.7).

**Why:** Tim asked whether the base docs were updated after the framework changes. They weren't: neither the 8 Nov durable writes (`866ada7`) nor OI-0226 PR B (#78) reached V2_APP_ARCHITECTURE (last edited 4 May), and several sync sections described behaviour that was never built or no longer true (Resync re-queuing dead letters, last-write-wins with no data loss, a Settings log viewer, a Resync confirm sheet).

**Scope:**
- **(a) Map:** [`DOCS_MAP.md`](DOCS_MAP.md) (repo root) maps every `src/` area (data and sync layer, store, entities, calcs, each `features/*` folder, UI, PWA, i18n, platform), `supabase/`, `scripts/`, `.github/` and `.githooks/` to the V2_* doc sections, V2_CALCULATION_SPEC formula ids and the current briefs. Built from the tree on main `b4cb9335`. Design keeps it current.
- **(b) PR rule:** any PR that changes a mapped code area updates its mapped doc section(s), links the Design docs change that does, or carries `Docs unaffected because <reason>.` in the PR description. Homelab Git Bridge does not merge without one of them. Text in `AGENTS.md` → "Docs map rule (OI-0231)". There is no PR template in the repo, so none was changed.
- **(c) Orchestrator** checks for the update, link or line before bringing a merge to Tim.
- **(d) Monthly docs drift check:** recurring GTHO Design task, 1st of each month at about 9 AM ET, first run 2026-12-01 (routine set up by Orchestrator). Design compares the docs against code changed on `main` in the past month using `DOCS_MAP.md`, prepares a docs-only fix branch (never pushed) when anything drifted or a new area is unmapped, and sends it to Orchestrator for Tim's land yes. No drift → no message.
- **CI check (Build task, spec only; no CI code in this commit):** on every PR into `main`, list the changed files against the base, match them to `DOCS_MAP.md` rows, and pass only if (1) a mapped doc file changed in the PR, (2) the PR description contains a line starting `Docs unaffected because`, or (3) it links a Design docs change. Fail with the list of mapped areas and their docs. Docs-only PRs pass. Build proposes where it runs (Forgejo Actions if available, otherwise a Git Bridge pre-merge check; the GitHub deploy workflow runs after merge, too late) and how the PR body is read; Design reviews.

**Tim, 2026-11-18 1:35 PM ET (via Orchestrator):** "Yes, keep all three options" (update the docs, link the Design docs change, or `Docs unaffected because …`). **Map upkeep 2026-11-18:** `src/data/unacked.js` (OI-0230 PR 1, now merged as PR #82 `d22e004`) added to the `custom-sync.js` row; OI-0232 and the server-guards brief linked.

**Related:** OI-0230 (first cleanup), OI-0148 (commit-msg hook, same enforcement pattern).

**Origin:** Tim, 2026-11-18 1:09 PM ET, via Orchestrator.

---

### OI-0230 — Sync durability: silent save loss and the 23 Jun Resync revert

**Added:** 2026-11-18 | **Area:** v2-build / sync / data integrity | **Priority:** P1 — PR 1 now

**Status:** **APPROVED (Tim, 2026-11-18 1:00 PM ET, via Orchestrator):** "Yes, have Design write the sync durability OI and brief, and start Build on queue-first, 0-row failure and the Resync fix". **Resync design confirmed (Tim, 1:10 PM ET, via Orchestrator: "Ok on the sync fix").** **PR 1 (A + B + D) MERGED as PR #82, `d22e004`** (implementation commits `0f7176b`, `cb54028`); Tim approved merge and publish ~3:56 PM ET via Orchestrator. Design's earlier four Resync blockers are addressed in the merged code (Send replans under lock, only compared work dropped, legacy letters can't compare, never-acked creates sent once). As-built docs follow-up by Design. Known limit **K1** remains for PR C. No migration, RLS or data change without Tim's explicit yes plus a verified backup. Numbered OI-0230 because OI-0229 is reserved by the unpushed implied-pasture docs branch (`445a025b`).

**Tim's decisions (2026-11-18 1:00 PM ET, via Orchestrator):** (1) write the OI and brief, start Build on A, B and D; (2) keep "Resync to server" but it only pushes rows newer than the server's `updated_at` and never replays stale full rows (design confirmed 1:10 PM ET: only this device's unconfirmed work, newer-only, confirm sheet, real sent/failed results); (3) **declined:** minimum-build enforcement (F) and the logout block; (4) devices: phone, Mac, Omarchy; (5) ever entered weaning, sires, heat, BCS or treatments in v2: "Not sure".

**Tim's answers 2026-11-18 1:15 PM ET (via Orchestrator):** both an **iPhone Home Screen app** and a **Mac Dock app**; Tim does the Finder searches and offline exports himself per the recovery report §7A / §7B; paper or vet records "not sure"; **v1: leave it alone** (the v1 Supabase is not opened); the Linux Chrome device on Nov 9–10 was Tim on Omarchy. **1:35 PM ET (via Orchestrator):** docs rule keeps all three options (OI-0231); confirmed-bred marks **re-entered by hand, no DB update**; if the exports show no weaning, sire, heat, BCS or treatment entries, they count as **never entered**; **add a confirmed-bred date** → [OI-0232](session_briefs/CONFIRMED_BRED_DATE_2026-11-18.md) (migration needs Tim's yes plus a backup); **spec both E and I** → [SYNC_SERVER_GUARDS_2026-11-18.md](session_briefs/SYNC_SERVER_GUARDS_2026-11-18.md): E is OI-0226 PR C widened to all farm tables, I is OI-0233; each apply needs Tim's yes plus a backup. Brief §3 items 6–14, §7 trimmed.

**Why:** Tim's confirmed-bred report (12:36 PM ET): 0 of 97 animals have `confirmed_bred = true` though he ticked them (early spring, Safari). The form and mapping are correct; the loss is in sync. No cow row has been written on the server since 23 Jun 2026, when a stale tab (`768b6e3d`, build `b2026-05-08.1052-532aa21`) pressed "Resync to server" twice (4:27 and 4:28 PM ET) and rewrote every row with a mid-May copy; **about 980 rows** still carry that version. Root causes on main `b4cb9335` (brief §2): F1 Resync full-store push with old stamps (`push-all.js:99-128`); F2 online saves only in memory for up to about 90 s (`store.js:106-110`, `custom-sync.js:237-247`); F3 0-row updates counted as success (`custom-sync.js:518-526`); F5 full-row writes with no server guard; F9 durable writes never start a send; plus the end-of-flush rewrite that drops non-durable entries enqueued mid-flush (`custom-sync.js:643-649`).

**PR 1 as-built (PR #82, `d22e004`; brief §4):**
- **A queue-first:** every save (incl. deletes) is written to `_sync_queue` before any send and fails visibly if it can't be; entries leave only when confirmed sent, dead-lettered or superseded; nothing enqueued mid-flush is lost; every save and every durable write flushes promptly; #78 ordering, write-order clock and dead-letter rules unchanged.
- **B 0-row update is a failure:** session check before sending; no session or expired JWT → stays queued, never dead-lettered for auth; 0 rows with a valid session → dead-lettered at once with a `zero_rows` reason, never marked sent, replayed only as `update`.
- **D Resync:** full-store push removed; sends only this device's unconfirmed work (queue, dead letters, rows changed since the last confirmed server ack via a new persisted per-row marker), each only if strictly newer than the server copy; no-`updated_at` tables only as creates of missing rows; a row is never resent just because it's missing on the server; confirm sheet with counts; awaited sent / skipped / failed result; failures dead-lettered with a reason. Client checks aren't airtight (stale tabs, clock skew); the backstop is OI-0226 PR C. Round 2 as-built: plan under a short lock, release it before the sheet, re-plan at Send with fresh server stamps; leaving the screen = Cancel; `entrySigs` / `letterSigs`; "already on the server" count for existing no-stamp rows; singular strings; one session check per flush; header "Signed out · {count} changes waiting" (grey); resume on `SIGNED_IN` / `TOKEN_REFRESHED`. Known limit K1 for PR C. Comment corrected.

**Locked (Q4–Q6, Tim, 2026-11-18 ~3:56 PM ET, via Orchestrator):** restore keeps backup timestamps; reject saves >10 min ahead with fix-your-clock message; order OI-0233 then OI-0226 PR C. **Later slices (not in PR 1):** C real pull errors, pagination, amber state; E changed-fields-only updates, edit-on-top stamping and stale-write handling plus OI-0226 PR C's DB guard on all farm tables (spec: [SYNC_SERVER_GUARDS](session_briefs/SYNC_SERVER_GUARDS_2026-11-18.md) Part E; the `.lt('updated_at')` conditional update was deferred here from PR 1; Tim's yes plus a backup); G sync problems sheet (no logout block); H telemetry; I RLS tightening = **OI-0233** (Tim's yes plus a backup); J never-set columns (`todos.created_by`, `batch_adjustments.adjusted_by`). **Declined:** F minimum build; the logout block.

**Recovery (brief §6):** Phase 0 contain (network off before opening the app; no Resync, no red-dot tap, no clearing data or logging out); Phase 1 offline export of the Mac's Safari storage, the phone (Safari tab and/or Home Screen app via the Mac's Web Inspector) and Omarchy's browser, then a SELECT-only diff against prod by `id` and `updated_at`; Phase 3 re-enter in the app (preferred) or a column-limited UPDATE with Tim's yes plus a backup; never replay old full rows. Steps: Design working file `CONFIRMED-BRED-RECOVERY.md` (written 2026-11-18; Orchestrator holds it; Tim does §7A / §7B himself). Phase 3 is by hand (Tim, 1:35 PM ET).

**Base docs corrected in the same commit (OI-0231 first cleanup):** V2_APP_ARCHITECTURE §4.2, §4.6, §5.1, §5.2, §5.4; V2_INFRASTRUCTURE §3.5, §3.6, §4.1, §9; V2_UX_FLOWS §20.3, §20.5; V2_DESIGN_SYSTEM §4.7. PR 1 behaviour was labelled "intended" until merge; **Design flipped the labels to as-built after PR #82 (`d22e004`)**. **Follow-up 2026-11-18 (docs only):** PR 1 behaviour with no doc yet was described as "in review" and is now as-built (PR #82): the signed-out header state (UX §17.2, DS §3.14), the dead-letter log shape (INFRA §3.5, SCHEMA §11.1), the `_sync_unacked` / `_resync_skipped` keys and the legacy-letter rule (ARCH §5.2); `DOCS_MAP.md` gains `src/data/unacked.js`.

**Related:** OI-0226 (PR B #78 is the base; **PR C is the DB guard** and the server backstop), OI-0232 (confirmed-bred date), OI-0233 (insert RLS), OI-0184, OI-0049 / OI-0050, OI-0054, OI-0214 (FA fixes never verified through sync), OI-0231.

**Schema / CP-55/CP-56 impact:** PR 1 none (client only; new localStorage keys `_sync_unacked`, `_resync_skipped`). E: triggers only, no backup shape change (restore path in the spec, E.4). I: policies and grants only. OI-0232 has its own impact line.

**Origin:** Tim's confirmed-bred report 2026-11-18 12:36 PM ET; Design investigation and save-path audit (SELECT-only); decisions 1:00 and 1:10 PM ET, all via Orchestrator.

---

### OI-0228 — Internal ids shown in UI strings

**Added:** 2026-11-17 | **Area:** v2-build / ui | **Priority:** low

**Status:** **DONE — LIVE at `b2026-12-23.1732-a516eb0` (PR #780, `a516eb04`, branch `fix/oi-0327-0228-tz-tests-ui-ids-r1`), merged Dec 23, 2026, 12:21 PM ET** (2026-12-23). **#384 can close.** The UI never shows internal ids. Name events by paddock title, with fallback "another event".

**Where (corrected 2026-12-23; `src/features/events/retro-place.js` no longer exists, removed in `cf179821`):**
- `src/data/store.js` `closeGroupWindow` toast. It now reads `<group> ended on <paddock names or another event> as of <date>` via `eventDisplayNameFrom` (no store import cycle).
- Event, paddock, and group fallbacks in `src/features/events/index.js`, `wizard-shared.js`, `event-start.js`, `open-cohort.js`, `move-wizard.js`, and `src/features/feed/pool-forms.js`.
- Animal labels in the health sheets, the cull sheet, and the Animals screen (`src/features/animals/index.js` list, pickers, edit header, dam select, sire/AI bull labels, clear-dam confirm). Tag, then name, then EID, then "Unnamed". An AI bull with no name says "Unnamed".
- Feed transfer rows in `src/features/events/detail.js` and `src/features/reports/index.js` say "moved in" or "moved out" and drop the transfer id.
- Field Mode (`src/features/field-mode/index.js`) still shows `A-` plus a short id; it is out of scope for this PR. Tracked as OI-0361 (lines 395 and 429 on `2814ef6d`).

**Origin:** Design review of OI-0226 PR #75, 2026-11-17.

---

### OI-0226 — Window integrity: group windows never outlive their event

**Added:** 2026-11-17 | **Area:** v2-build / events / sync / schema | **Priority:** after the forecast orphan-window fix PR (`fix/forecast-orphan-windows`)

**Status:** **PR A merged** as [#75](https://git.sarnford.com/Homelab/GTHO-v2/pulls/75) at `21f7caad`. **PR B merged** as [#78](https://git.sarnford.com/Homelab/GTHO-v2/pulls/78) at `7bf29a9d`: chain-only per-row sync ordering, a shared monotonic write-order clock for the four tables with no `updated_at`, and a 15 s request timeout; Design accepted ordering in the sync adapter in place of the brief's durable-write wording (brief §7). Known limit N6 (PR B): a dead letter on a table with no `updated_at`, queued before this upgrade, whose correction already landed under the old sync code, replays once on the first drain. It has no write order to compare against, and that can't be fixed on the client; PR C's stale-write refusal is the backstop. PR C (audit + migration + stale-write refusal) open, not started; it is also the server backstop for OI-0230 (sync durability, 2026-11-18); **2026-11-18 (Tim 1:35 PM ET, via Orchestrator: "Yes, spec both"):** the stale-write refusal is **widened to all 54 non-assistant tables with `updated_at`** (OI-0230 slice E); spec [SYNC_SERVER_GUARDS_2026-11-18.md](session_briefs/SYNC_SERVER_GUARDS_2026-11-18.md) Part E (refuse strictly older stamps with a dedicated error, equal allowed, future stamps over 10 min refused, no server re-stamp, client handling ships first, the four no-`updated_at` tables stay unguarded); suggested split PR C1 (stale-write) / PR C2 (window guard after Step 0); **locked Tim, 2026-11-18 ~3:56 PM ET, via Orchestrator:** OI-0233 goes first, then PR C; a CP-56 restore keeps the backup's original `updated_at` (restore exemption mechanism is an open Design gate, spec E.4); saves stamped more than 10 minutes ahead are refused with a fix-your-clock message (E.3.3); K1 from PR #82 (lost-reply create deleted elsewhere, recreated by Resync) is PR C's to close, mechanism still to specify; every apply needs Tim's explicit yes plus a verified backup; normalising the 4 J3 - 4 time-quirk rows (Step 0) needs Tim's yes plus a backup, asked through Orchestrator when PR C is ready. APPROVED (Tim, 2026-11-17 11:01 AM ET, via Orchestrator): "Yes, have Design spec the window-integrity item for Build after the forecast fix". Spec: [Window integrity, 2026-11-17](session_briefs/WINDOW_INTEGRITY_2026-11-17.md). Design reviews each PR. Any prod apply in PR C needs Tim's yes plus a backup. **Addendum 2026-11-17 (Design, found in PR #75 review):** slice (a) extends to paddock windows in PR A, in the same batch as the group-window clamp; required prod-sequence test; two prod paddock rows that end after their event are out of scope (cleanup needs Tim's yes plus a backup). PR A acceptance also adds a `pool.arrival` earlier-arrival refusal test and a time-aware reopen test. `reports/index.js` ~L192–222 'DMI by group' still sums closed-event windows (open under this item, likely PR A or a small follow-up). See brief §6.

**Why:** the FED-6 forecast read 2,041.56 lb DM/day (shown 2,042) against about 1,334 (1,333.56) because a Cow-Calf Herd window stayed open on the F - 1..5 event after it closed Jul 27. Five stray Cow-Calf Herd windows on the F - 1..5 and K - 1..5 events were cleaned on prod 2026-11-17 10:54 AM ET with a backup first (Tim approved all five 10:51 AM ET via Orchestrator; two zero-length at the close, Option 1, no deletes); all post-checks passed. Root causes on `2f341de7`: (1) a backdated close clamps only OPEN windows (`window-close-guard.js:69`, `move-wizard.js:576–580` and `:725`, `close.js:252–254`); (2) the date-conflict one-tap fix (`date-conflict-dialog.js:51–63`) and the close upsert the same row unordered (`store.js:100–110`, `custom-sync.js:242`) and the server keeps the last arrival. The forecast fix masks this but does not prevent it; the cull-sheet orphan-split skip is in the forecast fix PR.

**Scope (brief §3):**
- **(a) Backdated-close clamp:** setting or moving an event's close earlier reconciles every window on the event in one write, closed ones included (left after the close → clamped; open → closed at the close). A window that joined after the close is listed for the user (default zero-length at the close, or cancel), never changed silently. Reopen reopens only windows that ended exactly at the old close.
- **(b) One ordered save:** the one-tap fix and the close or move are one ordered save; a later local write to a row is never overtaken by an earlier one (coalesce or chain per row). Acceptance reproduces the A1 race.
- **(c) Arrival defaults to departure:** earlier arrival allowed with a non-blocking "This group would be in two places from X to Y." warning; same warning wherever a group would have two windows on one day. The pool-write refusal (`move-wizard.js:548`) stays.
- **(d) DB guard + stale-write refusal, gated:** only after a SELECT audit shows zero violations. Step 0: the 5 May time-quirk rows (4 on J3 - 4, 1 on Corral); dates compare only when a time is missing; any normalisation needs Tim's yes plus a backup. Trigger checks each `event_group_windows` write against its own event's current `date_out`; no rule on `events`. Server refuses an update older than the stored `updated_at`; client dead-letters it with a clear error (clock-skew risk noted). Next migration after 045 (046 if free), file only; each apply needs Tim's yes plus a backup. Future: close/move/reopen as one server transaction.

**Out of scope:** the 27 older March–July overlaps (9 from the Apr 14 import, 18 from arrival-before-departure moves), left as history unless Tim asks; class DMI rates (separate item).

**Schema / CP-55/CP-56 impact:** PR A and PR B none. PR C adds trigger functions only (no columns), so no backup shape change; Build confirms in the PR.

**Origin:** Tim's forecast report and stray-group cleanup 2026-11-17 (10:41–10:51 AM ET), root cause by Design, spec approved 11:01 AM ET, all via Orchestrator.

---

### OI-0223 — Show standard feed-unit labels in cards, details and reports

**Added:** 2026-11-16 | **Area:** v2-design / feed / units | **Priority:** low

**Status:** **LOCKED 2026-12-23** (Tim `t2640s10404`): standard feed-unit labels, plural when more than one of a unit. Display only. In build (Item #5b).

**Origin:** GTHO Build's question (5) on PR #60; Design ruling 2026-11-16.

---

### OI-0217 — Full transactional CP-56 restore

**Added:** 2026-11-11 | **Area:** v2-design / backup / restore | **Priority:** later, not scheduled

**Status:** open — DESIGN REQUIRED, do not build. Unit preflight in OI-0216 prevents deterministic invalid unit inputs from reaching mutation, but later network, concurrency or unrelated-domain failures can still leave partial restore. Define the all-or-nothing server restore contract, authority/fence preservation and failure/recovery semantics before implementation; no SQL, interface or schedule is approved here. Existing auto-backup recovery remains. CP-55/CP-56 spec impact must be assessed with that later design.

**Origin:** Accepted non-atomic restore limit in the 044 scope and independent review, carried as separate later work rather than expanding 044.

---

### OI-0218 — DB-level never-decrease guard for operations.schema_version

**Added:** 2026-11-11 | **Area:** v2-design / schema integrity | **Priority:** later, not scheduled

**Status:** open — DESIGN REQUIRED, do not build; **no SQL now**. Design's 2026-11-11 writer rule is being implemented in PR #56: ordinary operation writes omit the stamp; only migration SQL and CP-56 restore update it, with new operations initialized at the compiled ceiling rather than 14. CP-55 refuses a missing stamp. Track a DB-level never-decrease guard separately: the client omission rule is not database enforcement. Specify how the guard relates to restore/migration authority before building; no guard mechanism or exception policy is invented here. Assess CP-55/CP-56 impact during that design.

**Origin:** Schema-stamp regression question raised during ceiling-44 review; Design writer-rule lock, 2026-11-11.

---

### OI-0211 — iPhone voice start captures audio but produces no turn; Listening shows without a live connection

**Added:** 2026-11-10 | **Area:** v2-build / assistant / voice / iPhone Safari / shared sheet | **Priority:** P1

**Status:** **PARKED** 2026-12-23 per Tim `t2640s10404` (7:01 PM ET, via Orchestrator): "OI-0211 A: Leave voice hidden and park OI-0211." The Nov 10 fixes (truthful Connecting/Listening, bounded voice start, iOS capture fix) shipped in PR #49 (merge `207c0299`, 2026-11-10). They were never retested on iPhone, because OI-0268 (Tim t1319s5157, 2026-11-22) hid the floating mic bar and nothing in the app starts voice (`src/features/assistant/client/wiring.js:47`, `PUSH_TO_TALK_ENABLED = false`). Voice stays hidden. No code change. Earlier status kept for history: open — Build's read-only diagnosis received; Design rulings recorded 2026-11-10.

**Evidence (Build's read-only production diagnosis, relayed 2026-11-10; times ET).** Tim tapped the floating mic on iPhone Safari, iOS 18.7, at about 11:37 AM on `b2026-11-10.1517-b6689b2`, accepted first-use microphone permission and saw Listening alongside the Type here composer. A voice token was minted at 11:37:43 AM; voice billing settled the 10-minute worst-case cap, **not measured audio**. The testing recorder captured about 4 min 28 s locally and uploaded at about 11:42 AM. There were **zero transcribe calls, no voice transcript text and no voice turns**. Local capture succeeded; successful realtime delivery/transcription did not follow. There are no xAI socket logs, so a hung connect versus a connected-but-silent session is not established. The later typed message went through compose normally; it is not evidence of a successful voice turn.

**Source / diagnosis (Build's read-only diagnosis on `b6689b23`).** `src/features/assistant/client/session.js:236–241` sets Listening before connect. Mint and connect are unbounded. `turn_detection` is null, with no VAD: the turn ends only on “over” or a second tap; typing does not end the voice turn. `src/features/assistant/client/realtime.js:288–300` creates the AudioContext after an await without `resume()`; the context is **likely** suspended on iOS. Captured audio is not resampled, and the testing recorder is uncapped. These are Build's diagnosis findings; the iOS AudioContext cause remains likely, not confirmed. Root-cause confirmation still requires the iPhone retest. Retain mic-first mint, buffering, queued early end and generation/abort protections while fixing the startup sequence.

**Design rulings (2026-11-10, on Build's read-only diagnosis):**

- **Q1 — Manual turn ending:** keep “over” or a second tap, per Tim's 2026-11-08 lock. No `server_vad`.
- **Q2 — Typing while voice is live:** no typing during live voice; hide Type here while listening, per Tim. If a typed send nevertheless happens while voice is live, end the voice turn first.
- **Q3 — Transcription model config:** read the live realtime transcription model from server config instead of hardcoding it in `realtime.js`. The value stays `grok-transcribe`, pinned-validated. Changing that value is Tim's call.
- **Q4 — Overall startup bound:** 10 seconds from the tap to **both** `session.created` and the first audio chunk sent, with an `AbortSignal` threaded through the token broker and API fetch. Past 10 seconds, take the voice-unavailable path: release the mic, stop the recorder, discard the empty start and offer Type instead?. The deadline covers mint and connect, not just a socket substep.
- **Q5 — Testing recorder:** start only once the connection is live, stop in every teardown, and cap at 10 minutes. A session that never connects keeps no audio.
- **Audio capture:** create the AudioContext synchronously within the user gesture and call `resume()`; resample captured audio to **24 kHz** before sending.
- **Logging:** use the existing app logger, `src/utils/logger.js`, flushed to `app_logs`. Keep connection/turn milestones content-free; do not log audio, transcript text or private record data.

**Requirements:** Listening (status text, the floating bubble and the End control state) is shown only after the voice connection is live and buffered audio is flushing. Before that, show Connecting… or similarly plain wording (Design; Build may refine the copy). Enforce a 10-second overall bound from the tap to both `session.created` and the first audio chunk sent, threading an `AbortSignal` through the token broker and API fetch. Past 10 seconds, take the existing terminal / voice-unavailable path: release the mic, stop the testing recorder, discard the empty start and offer Type instead?; never leave the mic open. Keep manual turn ending by “over” or a second tap, with no `server_vad`. Hide Type here while listening and show only Listening plus End; restore the box when the turn or voice ends (Tim; OI-0207 follow-up). If a typed send happens while voice is live, end the voice turn first. Read the pinned-validated realtime transcription model from server config; keep `grok-transcribe` unless Tim changes the value. Create the AudioContext synchronously within the user gesture, call `resume()` and resample captured audio to 24 kHz before sending. Start the testing recorder only once the connection is live, stop it in every teardown and cap it at 10 minutes; a session that never connects keeps no audio. Fix the iOS root cause, not just the UI; the likely AudioContext cause is confirmed only by iPhone retest. Add content-free connection and turn logging through `src/utils/logger.js`, flushed to `app_logs`: connect state, session created, first audio chunk sent, input transcription events and turn emitted, without audio, transcript text or private record data. Listening must reflect a genuinely live connection, not permission success or token mint.

**Implementation gate:** The 10-second overall startup bound is a Design ruling, not an open numeric decision. Build reports the root-cause repair to Design/Orchestrator and confirms it by iPhone retest; the likely iOS AudioContext diagnosis is not a proven cause before that test. Preserve one shared composer/lifecycle, review-before-save, consent and empty/nonempty-session cleanup guards. No shared snapshot patch under `vendor/` is authorized; raise a reusable runtime gap to its owner if found.

**Acceptance criteria:**

- [ ] On Tim's iPhone Safari, first-use permission followed by a spoken entry and “over” produces one voice turn, with transcription and compose evidence; granting permission alone cannot show Listening. Repeat with permission already granted.
- [ ] Automated startup-state tests cover mic acquired / mint pending / connect pending / live and flushing, with Listening/status/bubble/End agreeing. A forced hung mint/connect, missing session.created or missing first-audio-send milestone reaches the terminal path at the 10-second overall deadline from tap, never Listening. AbortSignal reaches the token broker and API fetch; tracks stop, no recorder starts before live, empty-start cleanup runs once and Type instead? is offered. Late completion cannot reopen capture.
- [ ] Tests verify AudioContext creation synchronously in the user gesture, resume(), and resampling to 24 kHz before sending (including non-24-kHz capture input). Focused AudioContext/flush/turn coverage and the iPhone retest demonstrate the actual root cause is fixed, not merely hidden by a status change; keep the iOS cause labelled likely until that retest.
- [ ] The shared sheet hides Type here during live listening and restores it after turn end, stop or failure; header Cancel and close still perform the shared lifecycle. A typed send attempted during live voice ends the voice turn before text is sent. Manual “over” and second-tap ending remain covered; no server_vad is enabled. A forced connect failure cannot strand a recording or allow a late callback to reopen it.
- [ ] Testing recorder tests prove it never starts before the connection is live, stops on every teardown and at the 10-minute cap, and retains no audio from a session that never connects.
- [ ] Realtime transcription model is supplied from server config, pinned-validated as grok-transcribe; no client hardcoded replacement or value change is introduced.
- [ ] Content-free logs through src/utils/logger.js, flushed to app_logs, identify connect state, session-created, first-chunk, transcription-event and emitted-turn milestones (or the last milestone reached). Logs do not claim the worst-case voice settlement is measured audio.
- [ ] Existing early-end, buffered-audio order, stop-during-start, retry, stale-generation and terminal cleanup tests continue to pass; no save occurs without review.

**Schema / CP-55/CP-56 spec impact:** None expected — existing voice/session lifecycle and operational logging. Any newly required persisted shape or shared-contract change returns to Design before implementation.

**Related:** OI-0207 (shared sheet and Tim's hide-composer decision), OI-0200 (terminal teardown), OI-0202 (manual turn ownership), OI-0204 (buffered startup). Retest remains open.

**Origin:** Tim's 2026-11-10 11:37 AM ET first-use iPhone retest; Build's read-only production diagnosis; Tim's sheet-state decision relayed by Orchestrator at 11:46 AM ET.

---

### OI-0213 — Ordinary feeding-sheet writes are not atomic on a mid-save storage failure

**Added:** 2026-11-10 | **Area:** v2-design / feeding / storage / write atomicity | **Priority:** deferred (scope later)

**Status:** open — deferred by Design from PR #48; **not ready for Build**. No implementation or live data repair is authorized.

**Verified current sequence on `b6689b23`:** `src/features/feed/delivery.js:479–520` plans delivery/check/item rows; `:521–527` validates every entity before any write; `:528–546` checks aggregate requested stock by the actual shared batch/source pool. Validation/stock-preflight failure therefore writes nothing (no partial deduction, negative stock or duplicate leftover rows from those rejected inputs). This is the PR #48 preflight fix, not transactionality.

The ordinary sheet then loops delivery rows at `:547–554`, calling `deductDelivery` (`:548`) and `add('eventFeedEntries', …)` (`:553`) separately. It subsequently adds the optional feed check (`:555–556`) and each check item (`:557–559`). The catch at `:562–564` displays the error; this save sequence has no multi-row rollback. A mid-save storage failure can therefore leave earlier writes present even though the complete save failed. Do not describe preflight as atomic storage or infer that a live partial-write incident occurred.

**Later scope:** establish the durable all-or-nothing/recovery design, retry/idempotency semantics and failure-injection coverage across deductions, delivery rows, check and check items before handing to Build. Preserve the existing validated preflight and shared stock-pool behavior. No repair strategy, transaction mechanism or schema change is chosen here.

**Schema / CP-55/CP-56 spec impact:** None from this tracking note; assess with the later design if persisted recovery state or fields are proposed.

**Origin:** Design's deferred ordinary feeding-sheet storage-failure gap from PR #48 review, recorded 2026-11-10.

---

### OI-0214 — Manual-entry fix batch from the form audit (FA-01–FA-11)

**2026-11-11 checkpoint (updated 2026-11-16):** 042 and 043 are applied; 044 was applied on 2026-11-11 (OI-0216) and production stamp is 44. The earlier write-only/apply-gate paragraphs below are approval history, not current apply state. The 42/43/44 client release shipped with PR #56 (compiled ceiling 44, `ce1c987d`, published `b2026-11-11.1457-ce1c987`). FA-29 (OI-0219) is delivered by OI-0220 (approved 2026-11-16; PR #60 in review).

**Status:** Existing-field fixes ready for Build (Tim, 2026-11-10), ahead of OI-0210. Scope approval was relayed by Orchestrator at 12:27 PM ET. Tim's 12:42 PM ET decisions retain heat recording from Breeding and retain free-text sire name and EPDs through new fields. FA-10a can ship without a migration; FA-10b is specified below for Build to write the migration file only. **FA-10b apply is blocked: needs Tim's explicit approval at the time plus a backup first; Orchestrator brings that checkpoint to Tim.** FA-15a uses existing fields and needs no migration. Tim's feed decisions via Orchestrator on 2026-11-10 ET add FA-24/25/27/28 and lock FA-26: event/type/location pools (1:50 PM), returned-feed batch option A and migration 043 written only (1:55 PM). FA-26 is released to Build in the order below. Each 042/043 apply needs its own explicit yes from Tim at the time and a backup first. Nothing here authorizes production data repair or application of SQL.

**Source:** [Form entry audit, 2026-11-10](session_briefs/FORM_ENTRY_AUDIT_2026-11-10.md), audited base `b6689b23`. That document remains a historical audit with its original pending-review status; this item is the later approval of the manual-entry batch, not approval of every voice finding or OI-0210 rollout slice.

**Locked fix order:** FA-01 → FA-28 → FA-02 → FA-03–FA-09 (existing-field portions) → FA-24 → FA-25 → FA-27 → FA-10a → FA-11 → FA-10b (042 written, not applied) → FA-26 (043 written, not applied), then the rest in the audit's existing order; FA-15a retains its separate approval. This preserves the previously approved FA-11-before-FA-10b sequence while inserting FA-01→FA-28 and FA-10b→FA-26. Reconcile touched form, validator and SQL rules. FA-01 is a hard prerequisite for FA-26. Only FA-10b and FA-26 specify schema expansion; no RLS change, production data repair or general voice rollout is authorized.

**Regression rule:** Every FA below needs a real form-to-record regression: populate the actual controls, invoke the actual Save/Delete action, then assert the stored row and relevant side effects, including the queued Supabase-shaped payload where applicable. Do not replace the entity/store save path with a mock, duplicate its payload in a test, or count entity-only tests as form coverage. Exercise Add/Edit where both exist, invalid-input no-write behaviour and unit/time boundaries relevant to the change. Existing green tests did not catch these defects.

#### Manual-entry batch — evidence, required behaviour and acceptance

- **FA-01 — Event-detail feed Add/Edit/Delete and located inventory.** Evidence: `src/features/events/feed-entry-inline-form.js:140–178` mutates only scalar `batches.remaining`; delete reverses only that scalar at `src/features/events/detail.js:970–976`. The located-inventory path is `src/features/feed/batch-balances.js:49–71,170–184`. A local real-store edit probe produced remaining 9 against holding total 8 after reducing a located feed entry from two to one.
  - Required: all three entry actions must maintain the same source-location holdings invariant as located feeding. Keep `batch_location_balances` consistent with `batches.remaining`; preserve/recover the original source for reversals and batch/source changes. Handle unlocated legacy entries explicitly rather than assigning an invented location. Prevalidate before mutation and retain existing recovery guarantees. Historical divergence needs separate read-only assessment and Tim approval before repair.
  - [ ] Actual Add/Edit/Delete actions assert feed row, exact source-location balances and their sum versus remaining; cover decreasing/increasing quantity, batch/source changes, deletion/reversal, legacy unlocated stock and rejected overdraw. No unintended unrelated holding changes.
- **FA-02 — Metric feed-type default weight corruption.** Evidence: `src/features/locations/index.js:1147` always displays converted pounds; `:1161–1166` converts back only in imperial mode. `src/entities/feed-type.js:35,69` stores the result as kg.
  - Required: align displayed value/label and Save conversion with operation units, preferably through the canonical feed-type editor. An unchanged metric edit must not multiply stored kg by about 2.20462. Do not infer or repair existing corrupted values in this batch.
  - [ ] Actual metric Add/Edit/unchanged Save preserves entered kg within declared precision; imperial Save converts exactly once; persisted `defaultWeightKg/default_weight_kg` and labels agree.
- **FA-03 — Breeding Save, heat routing and dropped fields.** Evidence: the breeding sheet's 'Observed heat' subtype (`src/features/health/breeding.js:35,50–55,125`) currently fails because it writes method='heat' to animal_breeding_records (`:122–127`) and VALID_METHODS is ['ai','bull'] (`src/entities/animal-breeding-record.js:20`). The same Save sends date/time and expectedCalvingDate instead of bredAt and expectedCalving; sireName has no entity/column yet (`breeding.js:122–124`; `animal-breeding-record.js:3–38,54–89`).
  - Required: keep heat recordable from the breeding form. Route the heat subtype to `animal_heat_records` through `HeatRecordEntity`, with `observedAt = date + time` (time defaulting to `00:00`, matching `src/features/field-mode/index.js:405–410`) and notes. Don't add 'heat' to the breeding method enum, and don't remove the subtype. For AI/bull, map date/time to `bredAt/bred_at` and optional expected date to `expectedCalving/expected_calving`, preserving declared time semantics and chosen sire references. Retain free-text sire name through the new `sireName/sire_name` contract in FA-10b; that persistence portion waits for the approved, backed-up migration apply and column verification, not the independent date/expected-date/heat fixes. Do not overload notes, technician or a sire FK with the name.
  - [ ] Drive the real breeding Save with heat selected: exactly one heat record, correct animal/observedAt/notes and queued observed_at payload, no breeding row; cover entered time, blank time → 00:00, invalid input/no writes. Actual AI/bull Saves persist correct timestamps, method, expected date and chosen sire references; sireName round-trips after FA-10b is applied. No heat enum expansion or removed subtype.
- **FA-04 — BCS Save.** Evidence: `src/features/health/bcs.js:74–75` sends date/time; `src/entities/animal-bcs-score.js:15–50` requires scoredAt and maps scored_at. A real-sheet probe rejects Save with scoredAt required.
  - Required: explicit date/time-to-scoredAt mapping, with local/display-time semantics preserved. Align score validity with the form's species scale (sheep/goat 1–5, other supported species 1–9); no new scale invented.
  - [ ] Actual Save produces the correct stored animal, scoredAt, score and likelyCull; test both scale families, invalid/missing/nonfinite score and invalid date/time without partial writes.
- **FA-05 — Standalone Heat Save and entry points.** Evidence: `src/features/health/heat.js:55–56` sends date/time; `src/entities/animal-heat-record.js:14–41` requires observedAt and maps observed_at. A real-sheet probe rejects Save with observedAt required. Reachable from Animals > edit an existing non-bulk female > Heat history > '+ Record heat' (`src/features/animals/index.js:1773,1810,1841–1846`). The Field mode 'Record Heat' tile already uses the correct entity/store payload (`src/features/field-mode/index.js:40,142,201–225,405–410`); this is static contract evidence, not a new live-sync claim. Heat is absent from `FIELD_MODULES_DEFAULT` (`:43`); users enable it in Settings field mode quick actions (`src/features/settings/index.js:276–291`).
  - Required: translate the chosen date/time to observedAt, using date + time with blank time defaulting to 00:00 as in Field mode; keep notes. Fix the standalone sheet and FA-03's breeding heat route without regressing the already-correct Field mode route or changing default quick actions.
  - [ ] Actual standalone Heat Save persists animal, observedAt and supplied notes; entered historical/local time and blank-time default survive mapping; invalid date/time leaves no row. Exercise the Animals entry point and retain coverage of Field mode's existing canonical heat Save.
- **FA-06 — Group weights.** Evidence: `src/features/animals/index.js:1311–1317` sends date and omits source; `src/entities/animal-weight-record.js:17–44` requires recordedAt and source (manual/group_update/calving/import).
  - Required: map the selected date to recordedAt and use the existing `group_update` source for a group update. Respect individual versus composite per-head/display versus stored-total semantics. Validate the complete proposed list before creating any row or splitting a group window.
  - [ ] Actual group Save creates the intended N weight records with correct date/source/kg and expected window effect; mixed individual/composite cases use the right head basis; a bad row does not leave earlier writes or splits behind.
- **FA-07 — Move feed out.** Evidence: `src/features/events/move-feed-out.js:248–252` sends checkDate; `src/entities/event-feed-check.js:15–37` requires date. The exact-payload probe fails before downstream writes.
  - Required: use the canonical check date and keep the full operation coherent: check/items, feed removal, source restoration or explicit destination placement. Correcting a key alone does not prove the compound save safe. Do not choose a destination paddock implicitly.
  - [ ] Actual Save persists the check/date/items and the intended removal/destination rows; assertions cover source balances/remaining, selected destination and rejected input with no partial result.
- **FA-08 — Locations Apply input shortcut.** Evidence: `src/features/locations/index.js:1305–1314` sends date/productName rather than appliedAt/productId and lacks quantity. `src/entities/amendment.js:19–61` requires appliedAt; the full form's supported save is `src/features/amendments/entry.js:343–396`.
  - Required: route through the full supported amendment form or an equivalent canonical adapter, preserving selected source/product, timestamp, explicit quantity/unit and location allocations. Do not invent defaults for missing quantity or store a product label as a foreign key.
  - [ ] Starting at the Locations shortcut, the real Save persists a valid amendment and correct linked locations, product/manure reference, quantity and units; blank/invalid required inputs do not create a parent or orphan children.
- **FA-09 — Animals treatment-type manager.** Evidence: `src/features/animals/index.js:1164–1179` sends category; `src/entities/treatment-type.js:13–32` requires categoryId. Settings already sends the supported field at `src/features/health/reference-tables.js:222–225`.
  - Required: select/resolve a real category record and save categoryId, preferably through the existing reference editor. No category label or guessed foreign key.
  - [ ] Actual manager Save creates the named type with the chosen stored categoryId/category_id; missing/unresolvable category produces a visible error and no row.
- **FA-10a — Sire registration mapping (no migration).** Evidence: `src/features/animals/index.js:1218,1249–1250` reads/writes regNumber; `src/entities/ai-bull.js:9,22,45,59` uses regNum/reg_num. The DB already has `reg_num text` (`supabase/migrations/009_d9_livestock_health.sql:5–15`).
  - Required: use regNum in both the manager Save payload and registration display. Keep existing name/breed/reference identity. This correction can ship without FA-10b; it does not authorize dropping or disabling the retained EPD/sire-name fields, nor claim their existing data-loss bug is fixed.
  - [ ] Actual manager Save and re-render/pull round-trip registration through regNum/reg_num, including blank; no migration or version bump for FA-10a. Track EPD persistence separately under FA-10b.
- **FA-11 — Locations soil-test shortcut.** Evidence: `src/features/locations/index.js:627–634` sends organicMatterPct and uses `parseFloat(...) || null`; `src/entities/soil-test.js:34–64,78–104` supports organicMatter/organic_matter. The full form correctly uses organicMatter at `src/features/amendments/soil-tests.js:168–184`.
  - Required: use the canonical soil-test adapter, preserve supplied organic matter and distinguish valid entered zero from blank. Apply the same numeric/unit/date rules as the full form, without inventing an agronomic conversion.
  - [ ] Actual shortcut Save persists organic matter and supplied zero N/P/K/pH values when valid under the agreed shared rules; blank remains null, invalid/nonfinite values are rejected, and the full form and shortcut produce equivalent mapped records.

#### FA-10b — Retain breeding sire name and sire-manager EPDs (MIGRATION NEEDED)

**Decision and gate:** Tim chose to keep sire name and EPDs by adding fields (12:42 PM ET, 2026-11-10, via Orchestrator). Build writes the migration file but **does NOT apply it**. Applying needs Tim's explicit approval at the time plus a backup first; Orchestrator brings that to Tim. This item explicitly overrides the same-session apply expectation in `AGENTS.md:189–201` for this work: leave it marked written/not applied, not complete. Do not release entity/feature writes of the new columns until the approved apply and column verification. Existing-field FA-03/FA-10a fixes stay separable.

**Write targets and simplest matching shape (Design spec):**

| Source / destination | New DB column | Entity field | Type / nullability / default |
|---|---|---|---|
| Breeding AI/bull free-text sire input → `animal_breeding_records` | `sire_name` | `sireName` | `text`, nullable, DEFAULT NULL; optional JS string/null, default null |
| Animals AI sire manager EPD input → `ai_bulls` | `epds` | `epds` | `text`, nullable, DEFAULT NULL; optional JS string/null, default null |

- The manager already persists sire name to existing required `ai_bulls.name`; **do not add another name column there**. Manager Save calls `AiBullEntity.create` and the store with `AiBullEntity.validate/toSupabaseShape`, targeting `ai_bulls` (`src/features/animals/index.js:1246–1250`; `src/entities/ai-bull.js:3–35,38–64`). DB name is already text NOT NULL (`supabase/migrations/009_d9_livestock_health.sql:5–15`).
- Breeding's two free-text inputs feed `data.sireName`, then `BreedingEntity.create`, validation and `toSupabaseShape` to `animal_breeding_records` (`src/features/health/breeding.js:63–80,122–127`; `src/entities/animal-breeding-record.js:3–89`). Existing sireAnimalId and sireAiBullId remain nullable references, independent of the optional entered text. Keep the entered text on the breeding row; do not create/resolve sire identities implicitly, overwrite references or repurpose semen/technician/notes. No new FK or automatic name/registration snapshot behaviour is introduced; the manager's existing snapshot claim (`animals/index.js:1208`) must not claim an unimplemented registration snapshot.
- EPD capture is **one unstructured text input**, example `CE+8 BW-1.2 WW+68`, trimmed to string or null; display joins it as text (`src/features/animals/index.js:1220,1231–1249`). Recommend text rather than jsonb or per-trait numerics: the form collects neither a trait schema, breed-specific units nor structured values. Preserve the entered text (outer trim/blank → null); no parsing, numeric coercion, invented trait list, units or defaults. A future structured EPD editor is a separate product decision.
- **Backfill: none for the new domain values.** Earlier create/mappers discard sireName/epds (`src/entities/animal-breeding-record.js:22–38,54–89`; `src/entities/ai-bull.js:15–26,38–64`); there is no persisted source to reconstruct reliably. Existing rows get NULL. Do not infer names from mutable reference rows, recover from notes or repair production history. The schema stamp update is not a domain-data backfill.

**RLS impact — no policy changes:** Both tables already enable RLS (`supabase/migrations/009_d9_livestock_health.sql:17,216`). Migration `018_granular_rls_policies.sql:46,51,62–85` enumerates both tables and establishes row-level INSERT/SELECT/UPDATE/DELETE policies: INSERT WITH CHECK (true); SELECT/UPDATE/DELETE membership-scoped via operation_id. These row policies cover the new columns on the same rows; no new table, grant, FK or security-definer function is needed. Do not describe INSERT as membership-enforced: its existing permissive check is a separate security concern, not tightened or approved by this item. Verify actual policies/grants read-only before an approved apply; checked-in policy evidence is not live verification.

**Migration number / schema_version reconciliation:**

- At audited code base `b6689b23`, the highest checked-in file is **041_assistant_discard_empty_start.sql**, not 035: its `:79` stamps operations.schema_version to 41; `040_assistant_host_artifacts.sql:1039` stamps 40. The compiled restore ceiling is 41 (`src/data/backup-import.js:16`); the registry has 40→41 and advances both envelope and operations rows (`src/data/backup-migrations.js:218–223`). Therefore the next repository migration number is **042**, with target **schema_version 42**, provided Build rechecks/reserves the sequence before writing (if another migration lands first, stop and reconcile; do not reuse a number).
- Explicit discrepancy with the relay **'ledger 035 / schema_version 41'**: 035 is not the latest checked-in migration. There is no separately named tracked MIGRATIONS ledger at this base; the SQL directory and `src/data/backup-migrations.js` are the concrete sequence/registry. `V2_MIGRATION_PLAN.md:870–882` still shows the original empty-registry example; its actual numbering rule is `:897–903` (migration N stamps N and adds N−1→N). `:893` describes reading operations.schema_version, but file presence alone is not application. `AGENTS.md:46` still says verified stamp 39; `PROJECT_STATUS.md:28–35` still says 040 not applied/stamp 39, conflicting with checked-in support through 041. These are stale docs, **not proof of the live applied version**. No database was queried or SQL applied in this task. Before applying 042, Build/Orchestrator must reconcile live schema/history and all prerequisite migrations read-only; do not assert a live 41→42 solely from this tree.
- Stamp operations.schema_version to 42 in the migration and cover backup version 41→42; do not change the column default blindly or skip unmet prerequisites. Keep written/not applied distinct from verified production state.

**Build touch-points and acceptance:**

1. New numbered SQL file for only the two nullable text columns and schema stamp, with a clear Tim-approval/backup apply gate. No source, test or SQL is written by Design in this task. Update `FIELDS`, `create`, `validate`, `toSupabaseShape` and `fromSupabaseShape` in `src/entities/ai-bull.js:3–64` and `src/entities/animal-breeding-record.js:3–89`; nullable optional text must validate as string/null and missing older fields read as null. Keep name required, registration text and breeding methods ai/bull unchanged.
2. Wire actual controls through those entities and existing store save paths (`animals/index.js:1231–1252`; `health/breeding.js:122–127`). Store validates before persistence and queues mapped payloads (`src/data/store.js:194–220`). Keep the offline-first queue; no direct feature Supabase write. Pull registry bindings already exist (`src/data/sync-registry.js:103,109`; `src/data/pull-remote.js:63–76`) and push-all already imports the same mappers (`src/data/push-all.js:50,56,82,85`): verify both directions preserve the fields; no new entity/table registration is needed.
3. **CP-55/CP-56 spec impact:** CP-55 must serialize `ai_bulls.epds` and `animal_breeding_records.sire_name` in existing table arrays. CP-56 must preserve both and migrate older backups' missing fields to null, **without overwriting any supplied new-field value**. Add BACKUP_MIGRATIONS[41] for 41→42, advancing envelope and operations rows, and raise CURRENT_SCHEMA_VERSION to 42 only in the coordinated post-apply release. The existing serverHasMigration041/resolveOperationsSchemaStamp guard (`src/data/backup-import.js:202–240`) proves only 041, **not 042**; do not let importing stamp 42 onto a server lacking the new columns. Require verified 042 compatibility before new-shape writes/restore; retain the existing 040/041 restore fences. Export already selects database `*` (`src/data/backup-export.js:124,137`), includes both tables (`:64,70`) and reads the operation stamp (`:205–222`); import already orders them (`src/data/backup-import.js:24,63`), so no format_version, table-list or FK-order change is needed. Authoritative serialization, ceiling and acceptance notes are in `V2_MIGRATION_PLAN.md` §5.5, §5.9–5.11 and §5.13–5.14 (`AGENTS.md:308–333`; `V2_MIGRATION_PLAN.md:897–903`). Seven server-authoritative assistant/billing tables and existing backup exclusions remain untouched.

**Implementation lock (reviewed 2026-11-10 against the written 042 file; not applied):** the compiled restore and write ceiling stays hard-coded at 41, with no runtime opt-in flag. `BACKUP_MIGRATIONS[41]` is staged for 41→42 and must not run in the released importer. New-shape export, restore and stamp 42 wait for Tim's yes, a backup, the approved apply, an independent live column proof (the 041 RPC is not that proof), and a coordinated ceiling raise. 042 remains written but not applied.
4. [ ] Real manager Save/pull/readback preserves name, regNum and EPD text, including punctuation, blanks and nulls; both AI/bull breeding Saves preserve entered sireName and chosen references independently. Assert local persistence and queued snake_case payloads; no silent drops/non-string acceptance. Add entity mapping, offline push/pull, old-backup null-default and new-backup export→restore round-trip regressions; confirm version stamps and refuse incompatible restore before destructive work. After Tim approves and a backup exists, apply/verify columns, policies and version before publishing consumers. No live apply, restore or repair is authorized by this spec.

**Touched-contract gate:** For each touched entity, compare real controls, create/validate, to/fromSupabaseShape and checked-in SQL null/type/FK/check rules. Align required and conditional references, enums, finite/range checks, blank versus zero, dates and units. Do not introduce SQL-incompatible values or silently broaden product rules. FA-10b and FA-26 are the specified new-schema follow-ups, with both applies held; further requirements go back through Orchestrator to Tim. General FA-18 work on unrelated entities remains outside this batch.

- [ ] Tests demonstrate touched form/validator/SQL contracts agree, including invalid-input no-write cases and queued shape assertions, not only entity construction.

#### Feed follow-ups — FA-24–FA-28 (Tim via Orchestrator, 2026-11-10 ET)

Code citations below refer to audited live base `b6689b23`, not an assertion that fixes have shipped.

- **FA-24 — Feed-check saves leave DMI charts stale (no migration).** Dashboard lacks `eventFeedChecks` / `eventFeedCheckItems` subscriptions (`src/features/dashboard/index.js:114–129`). Event Detail's feed-entry subscription does not redraw the chart, its check-header subscription redraws only the list and items have no subscription (`src/features/events/detail.js:151–158`); chart inputs are `src/features/events/dmi-chart-context.js:31–39`.
  - Required: refresh mounted Dashboard and Event Detail charts on header/item create, edit, delete and remote changes; Detail must also redraw on feed-entry changes. Keep subscription cleanup correct.
  - [ ] Mounted-screen regressions drive real saves/edits/deletes and remote notifications, asserting updated charts without reopen; include feed-entry changes and teardown/no duplicate subscriptions.
- **FA-25 — Bracketed DMI history and check editor use date-only delivery boundaries (no migration).** `src/calcs/feed-forage.js:820–838`, notably `:825`, ignores time; `src/features/events/edit-feed-check.js:135–152` has the same defect. Use effective `(date,time)` boundaries consistent with `feed-forage.js:643–656,867–875`. Preserve strict-after: a check at or after a feeding includes that feeding; never replace this with blanket `>=`.
  - [ ] A 2-bale check plus a later 6-bale delivery counts 8; a post-delivery 8-bale check plus that delivery counts 8, not 14. Cover equal-time ties, the live Nov 5 9:00 AM / 10:00 AM / Nov 9 ET sequence, history brackets and the actual check editor's resnap calculations.

#### FA-26 — Event feed pools (LOCKED; MIGRATION NEEDED)

**Decisions:** Tim at 1:50 PM ET: batch identity ends at feeding, when inventory is deducted. Inside an event, fed feed is a pool keyed by **event, physical location and feed type**, not batch. Checks, carry to the next paddock, removal and DMI use that pool; no check-time split back to batches. The earlier proportional/oldest/newest A/B/C split question is retired. Tim at 1:55 PM ET chose **return option A**, a clearly labelled returned-feed batch, and authorized Build to **write migration 043 as a file only, not apply it**. These decisions were relayed by Orchestrator on 2026-11-10. No apply approval is implied.

**Pool conversion and units:**

- Replay records in effective date/time order, preserving FA-25's check-inclusive/strict-after boundaries. Feeding adds quantity × snapshot kg/unit as as-fed mass and that mass × DM% / 100 as DM mass. A check replaces that pool's remainder; removals subtract; carries add the exact removed masses. Leftovers blend with later contributions.
- For count quantity Q, as-fed mass M and DM mass D, blended kg/unit = M/Q and DM% = 100·D/M. A check of R units gives R·M/Q as-fed kg and R·D/Q DM kg. Weight by mass, never average percentages. Preserve each feeding's conversion snapshot, including differing batch quality/DM, rather than rereading mutable batch defaults.
- Count entry is allowed only when all contributions share a verified unit. Different bale weights are acceptable and labelled as an estimate. Mixed or unverified units (including `bal` versus `bale`) fall back to as-fed mass; that pool stays mass-based until empty. Do not silently normalize ambiguous units.
- Missing conversion is never zero or a guessed default. Positive checks, carries and removals need usable conversion; a confirmed zero remainder is allowed. Avoid division by zero for an empty pool.

**Forms, transfers and inventory:**

- Feed-check form: one card per type and physical location. Persist one new-style child per header/location/type with `feed_type_id`, conversion snapshot and null `batch_id`. Legacy batch children still resolve their type/conversion through their batch. Use independent pool anchors: a partial check must never zero other pools.
- Carry between paddocks is linked type-level removal/carry, conserving quantity, as-fed mass and DM exactly, with no inventory deduction or cost. Move-out uses the pool rather than asking which original batch remains.
- Return option A creates a clearly labelled returned-feed batch with the pool's type, unit, blended kg/unit and DM%, explicit storage location and durable linkage to the pool removal. Credit that batch's located balance **exactly once**; never credit an original lot or invent a purchase price. Prevalidate and recover the complete removal/batch/balance operation; retries must not duplicate the credit.
- Inventory feeding delivery rows retain `batch_id` and source storage location for reversal and cost. FA-01 is a hard prerequisite: every original deduction/reversal must keep `batches.remaining` equal to located balances. Pool checks/carries do not restore inventory or repair existing FA-01 drift. Historical divergence remains a separate read-only assessment and Tim-approved repair.

**History and voice:** No backfill or automatic rewrite of existing per-batch event rows/history. Read legacy rows compatibly; unchanged/no-op edits preserve them. An explicit edit of a legacy observation replaces its grouped children with one pool child as one recoverable operation. Never silently delete later checks. Voice/OI-0210 checks, carries and removals target type, location, quantity/unit and time; inventory feedings still take batch and source. The host derives conversion; the model never picks batches. This updates the target contract, not authorization for the general OI-0210 rollout.

**Migration 043 / schema stamp 43 — additive nullable shape, DEFAULT NULL for all new columns:**

- `event_feed_check_items`: make `batch_id` nullable; add `feed_type_id` (FK `feed_types`), `unit_snapshot`, `weight_per_unit_kg_snapshot`, `dm_pct_snapshot`. Enforce one new-style child per header/location/type while retaining legacy children.
- `event_feed_entries`: make `batch_id` nullable but required for inventory feedings; add the same type/conversion snapshots, entry kind (inventory feeding, pool carry, pool removal), durable transfer linkage, and return destination batch/storage-location references. Legacy null kind remains readable as legacy; do not rewrite it automatically.
- FA-10b retains 042 / stamp 42; reserve/recheck 043 after it. No domain backfill, no RLS change. Verify live policies before an approved apply; note the existing permissive INSERT policy without endorsing it. Each 042 and 043 apply needs **Tim's own yes at the time plus a backup first**, through Orchestrator. This overrides the normal same-session apply expectation: Build writes files only, leaves them marked not applied, and gates new-shape consumers on verified compatibility.
- **CP-55/CP-56 spec impact:** include nullable batch/type/conversion/kind/transfer/return fields, preserve links and FK dependency order, and add a 42→43 migration advancing envelope and operation stamps while defaulting absent fields to null without overwriting supplied values. Raise restore support to 43 only in the compatible release; retain earlier fences and reject incompatible restore before destructive work. Authoritative notes are in `V2_MIGRATION_PLAN.md` §5.5, §5.9–5.11 and §5.13–5.14. No backup/restore is run by this docs task.

**Implementation lock (reviewed 2026-11-10 against the written 043 file; not applied):** the compiled ceiling stays 41, with no runtime opt-in flag; `BACKUP_MIGRATIONS[42]` (42→43) is staged and must not run in the released importer. Accepted physical choices: `transfer_id` is a shared durable UUID token, not a cyclic entry FK, so §5.3a needs no new table, position or two-pass restore; entry `kind` values are `inventory_feeding`, `pool_carry` and `pool_removal`, with legacy rows keeping `kind` null; return links are `return_batch_id` and `return_storage_location_id`; a partial unique index on `event_feed_check_items (feed_check_id, location_id, feed_type_id)` where `batch_id IS NULL AND feed_type_id IS NOT NULL` enforces one new-style child per header, location and feed type and leaves legacy batch children outside the index. The index therefore does not allow two batchless pools of the same type at one location in one check, and it does not block legitimate legacy multi-batch children. It also does not prevent a mixed check that still has legacy children plus a new-style pool child for the same location and type, because legacy rows have `feed_type_id` NULL; the explicit-edit rule already replaces that grouped legacy set with one pool child. `transfer_id` pairing is application-enforced. A well-formed older backup can restore into a future 43-compatible release by preserving `batch_id` and defaulting only absent new fields to `null`. 043 remains written but not applied; apply still needs Tim's yes plus a backup first.
- Reports must retain batchless rows: audit `src/features/reports/index.js:148–153,565–568` and `src/features/events/detail.js:302–309`; no batch-required joins/filters that hide pool history.

**Touch-points at `b6689b23`:** `src/calcs/feed-forage.js:647–668`; `src/calcs/feed-state.js:6–56`; `src/features/events/move-wizard.js:307–320,755–772`; `src/features/events/move-feed-out.js:248–276`; `src/features/events/edit-feed-check.js:76–153,269–438`; `supabase/migrations/005_d5_events.sql:121–133,195–202`; the `src/entities/event-feed-entry.js` and `src/entities/event-feed-check-item.js` mappers; `src/data/backup-export.js:32–44` and `src/data/backup-import.js:15–55`.

**Acceptance (real form/store/queued-payload coverage, plus calc/mapper/backup regressions):**

- [ ] Same-type batches collapse into one location/type card; differing kg/unit and DM yield mass-weighted totals, including leftovers plus later feedings; no averaging of percentages or original-batch selection at check time.
- [ ] Verified common units permit count estimates; mixed/unverified units remain mass-based until empty. Missing conversion blocks positive check/carry/removal without writes; confirmed zero succeeds. Partial checks leave other pools unchanged.
- [ ] Linked removal/carry conserves quantity, as-fed kg and DM kg, with no inventory/cost effect; returned-feed batch gets the selected storage balance once, with blended conversion and no invented purchase price. Original batches are never credited by pool returns.
- [ ] Legacy totals/history remain unchanged on read/no-op edit; explicit conversion edits are recoverable and do not erase later observations. Batchless records remain visible in reports and Event Detail.
- [ ] FA-24 mounted refresh and FA-25 same-day/tie/history regressions remain green; delivery reversal retains FA-01 source-location consistency. Offline save, storage failure, recovery, retry/idempotency and push/pull preserve the whole operation and transfer links.
- [ ] CP-55→CP-56 round-trip retains all old/new rows, conversion snapshots and links; 42→43 null defaults preserve supplied data, version stamps advance correctly and incompatible-server restore fails before writes.

- **FA-27 — Backdated feed check silently retains current clock time (no migration).** Live Nov 9 observation saved at 1:39 PM ET, after the 1:00 PM ET feeding, so the check absorbed that delivery and produced a false deficit. When observation date is not today, show time and require explicit entry or confirmation, with no silent default; name the time in readback. Pre-feeding readings remain with Log feeding's carryover before/after step.
  - [ ] Changing to a historical date cannot save an unconfirmed clock time; create/edit/readback preserve the chosen local date/time and correctly order earlier/later feedings, including cancellation/invalid/no-write cases.
- **FA-28 — Event Detail feed-delivery editor omits time (no migration).** `src/features/events/feed-entry-inline-form.js:29–35,70–77,167–178,200–205` has no time control; edit preserves existing time through `src/data/store.js:224–231`. Tim reported having to delete/re-add at 1:53 PM ET.
  - Required: show and edit time; apply FA-27's explicit confirmation rule for backdated dates. Recompute and refresh on Save. Pair with FA-01 immediately after it in build order.
  - [ ] Actual time-only edit changes only effective time, with no inventory/balance mutation; date/time edits correctly recompute DMI on the mounted screen. Preserve batch/source and FA-01 invariants; no need to delete/re-add.

**Data notes — not repaired:** one “Peanut Hay” batch is filed under the grass feed type; round-bale grass batches mix `bal` and `bale`. These need Tim's own action, not automatic type/unit normalization or a production repair in this batch.

#### Design/Tim decisions

- **Breeding heat subtype — decided:** retain 'Observed heat' in Breeding and route its Save to animal_heat_records with observedAt/notes as FA-03 specifies. This supersedes the earlier undecided/remove recommendation; no heat value in the breeding enum.
- **Sire name and EPDs — decided:** retain them through new fields, with the exact minimal text-column spec and migration gate in FA-10b. FA-10a registration remains independent. Production apply approval is still outstanding, not implied by the decision to retain the fields.

#### FA-15a — Tagged stillborn calf: inactive animal linked to the calving record

**Status:** Ready for Build (Tim, 2026-11-10); existing-field representation. No migration is needed.

**Conclusion (verbatim):** A tagged stillborn calf is an individual animal with `active=false`, `cullDate` equal to the entered calving date, `cullReason='Died (natural)'` (the existing cull-sheet value; Tim, 2026-11-10, option B) and `cullNotes` identifying `Stillborn` (preserving any additional notes). The calving record keeps `stillbirth=true` and links its `calfId` to that animal. Do not create an open group membership or increase active heads for the stillborn calf. No migration is needed: these existing fields and the existing Died (natural) cull option can represent it; there is no animal status enum or cull-reason constraint to change.

Tim chose (2026-11-10, option B) the existing Died (natural) reason plus an explicit Stillborn note, with no new cull-reason list value, no new animal status column and no new enum. `animal_calving_records.stillbirth` remains the structured stillbirth evidence. Inactive animals appear in the existing Culls view, not the active animal list. Make the stillborn context visible from the linked birth/animal detail rather than presenting the calf as living. An untagged stillbirth retains the current no-calf-record path; this approval does not require inventing a tag.

**Read-only research and exact evidence:**

- `src/entities/animal.js:3–27,29–58`: FIELDS has no status or culled enum. It has active, cullDate, cullReason and cullNotes, plus birthDate, damId, individual/composite fields and confirmedBred. create defaults active to true and confirmedBred to false. `:60–76` does not enum-check cullReason; `:79–135` maps all four cull fields in both directions. `active=false` is the existing inactive/dead lifecycle representation, not a new literal status value.
- `src/features/animals/cull-sheet.js:25–36`: existing choices are Sold, Died (natural), Died (injury), Euthanized, Culled (production), Culled (health), Culled (age), Culled (temperament), Other. Stillborn is not an existing reason choice; per Tim's option B this scope uses Died (natural) with the explicit Stillborn note and adds no list value. `:88–103` sets active false/cull date/reason/notes and closes open memberships; `:117–131` updates live group windows. `:157–161` explicitly reactivates and clears cull fields: normal calving must not invoke reactivation.
- `src/features/health/calving.js:130–145`: a checked stillbirth with a nonblank tag already creates and links a calf, but supplies no active/cull fields, so the calf is incorrectly active today. `:159–173` may also create a membership and split a window even for that calf. `:177–192` saves stillbirth/calfId and clears dam confirmedBred. Preserve the link and dam clear; give the calf inactive fields at creation, not only after an observable active row has been published. Stillborn selection must bypass group assignment and live-head increments even if a group was selected before the checkbox changed. Optional class reassignment remains the separate FA-15 concern, not a newly decided policy here.
- `supabase/migrations/003_d3_animals_groups.sql:50–71`: active is boolean DEFAULT true, cull_date is date, cull_reason and cull_notes are text; no status column or reason CHECK/enum. The checked-in migration history adds no later cull-reason constraint. `supabase/migrations/026_add_confirmed_bred.sql:10` adds confirmed_bred BOOLEAN NOT NULL DEFAULT false. `supabase/migrations/039_animals_bulk_composite.sql:7–18` adds is_bulk/bulk_head_count and `animals_bulk_head_count_check`: `(is_bulk = false AND bulk_head_count IS NULL) OR (is_bulk = true AND bulk_head_count IS NOT NULL AND bulk_head_count >= 0)`. A tagged stillborn remains `isBulk=false`, `bulkHeadCount=null`, satisfying it. No constraint alteration is required. This is migration-source evidence, not live-schema verification.
- Active views/counts: `src/features/animals/index.js:321–333` excludes active false from All/group-filtered lists; `:87,327` includes it in Culls. `src/features/feed/index.js:334–341` skips inactive animals for active-animal DMI. The open-cow read at `src/features/assistant/farm-reads.js:14–25,52–59` excludes active false or any cullDate before checking female/cow-or-heifer role/confirmedBred false. Do not set confirmedBred true on a dead calf to hide it; false is the correct default and inactivity is the exclusion.
- Membership-based counts need more than active false: `src/calcs/window-helpers.js:31–49,98–103` counts live memberships and represented head, without filtering active. `src/features/dashboard/index.js:156–158` totals open memberships; group tiles at `src/features/animals/index.js:182–185` do likewise. Therefore **no open membership for a tagged stillborn** is essential. Do not globally change historical head-count helpers to zero all inactive animals: closed-window snapshots/historical membership counts must remain intact. Existing erroneous tagged-stillborn records/memberships are a separate read-only assessment and approved repair, not an automatic backfill here.

**Required regression acceptance:**

- [ ] Drive the real Calving Save for a tagged stillbirth: exactly one inactive individual calf has the entered tag/date/dam and the four cull fields above; the birth row has stillbirth true and the correct calfId; dam confirmedBred clears. Verify mapped queue payload and local persisted records.
- [ ] With a group preselected, toggling stillbirth on never creates an open membership or increases dashboard/group/live-window head count or active-animal DMI. Assert active animal list exclusion and existing Culls visibility. Ensure no transient active calf is emitted during Save.
- [ ] Assert the calf is excluded from the open-cow set/count even when female, confirmedBred false and given a cow/heifer role; role/class must not be the only protection. Existing live-calf and untagged-stillbirth paths remain correct; cancelled/invalid Save makes no unintended writes.
- [ ] Round-trip the existing active/cull fields and birth-to-calf link through entity mapping and CP-55/CP-56 test fixtures; historical closed-window counts are unchanged. No new schema field or enum, no schema-version bump.

**Verification/limits:** The isolated `/tmp/gtho-stillborn-status-probe.mjs` drives today's real tagged-stillbirth Save and observes active true, null cull fields, a linked stillbirth row and the dam cleared. A second entity/mapper/read-predicate probe verifies that the proposed existing-field shape validates, round-trips, is excluded from active filtering and returns outside-open-set even with cow role. These probes use disposable local data with networking/sync disabled, not production. `tests/unit/calving-confirmed-bred.test.js:59–71` already drives tagged/untagged stillbirth Saves but checks creation count/dam clearing, not inactive calf fields or memberships; `tests/unit/assistant/farm-reads.test.js:15–26` covers inactive/cull-date exclusions. No source or test changes were made in this docs task.

#### CP-55 / CP-56 backup impact

**FA-10b impacts CP-55/CP-56 spec.** Preserve `ai_bulls.epds` and `animal_breeding_records.sire_name`; missing legacy values become null via the 41→42 backup migration, with schema stamps advanced and live compatibility verified as specified above. No table/FK-order or envelope format change. FA-26 adds the separately gated 42→43 step and pool/transfer/return shape described above; it is not an existing-field fix. FA-10a and the other existing-field fixes need no schema bump. FA-15a retains existing active/cull fields and calf link/stillbirth column; cover those in round-trip fixtures. Existing animals/memberships/balances/feed/calving tables already export/import (`src/data/backup-export.js:18–73`; `src/data/backup-import.js:18–66`). Do not run a real backup/restore as part of this docs work; the pre-apply backup is a later explicitly approved operational checkpoint.

**Follow-up docs checks (2026-11-10):** unchanged `npm test` passed 233 files / 2342 tests and all 7 hook tests (12:46–12:53 PM ET, 467.20 seconds including hooks). `npm run lint` exited 0 (0 errors / 61 existing warnings); `git diff --check` passed. Only OPEN_ITEMS, PROJECT_STATUS and the historical audit decision overlay changed; no UUID values were added. No source, test or migration file changed, no database call and no push.

**Prior docs checks (2026-11-10):** unchanged `npm test` passed 233 files / 2342 tests plus all 7 commit-msg hook tests (run started 12:30 PM ET, 223.41 seconds). `npm run lint` exited 0 with 0 errors / 61 existing warnings. `git diff --check` passed. The commit uses the actual repository commit-msg hook. No source, test or migration file was modified; no push.

For schema requirements beyond FA-10b and FA-26, reassess schema version, export/import preservation and forward migration; label that new branch **MIGRATION NEEDED** with the exact proposed constraint and mark it **blocked: needs Tim approval + backup** before Build proceeds. That is a contingency, not the conclusion for FA-15a's existing-field representation.

---

### OI-0208 — One running assistant chat, live transcription and answerable question cards

**Added:** 2026-11-10 | **Area:** v2-design / assistant / conversation UX | **Priority:** P3 (follow-on direction, not part of the current fix batch)

**Status:** Queued, not ready for Build. Tim's direction: present the assistant as one running chat with live transcription of what he says or types, and question cards he can answer by tapping, typing or voice, replacing transient pickers and prompts. Design scopes this after OI-0205–OI-0207 plus OI-0209 ship; this note is not an implementation handoff.

**Contracts:** `conversation-runtime` and `feedback-module`, owned by Chief of Staff. GTHO is an adopter; any shared-contract change must be scoped with that owner, not patched into `vendor/` here.

**CP-55/CP-56 spec impact:** To be assessed during Design scoping; no new persisted shape is authorized by this queued note.

**Origin:** Tim's 2026-11-10 direction following the placement, feeding-loop and picker investigations.

---

### OI-0195 — Voice/AI foundation: one shared push-to-talk capability that both write-entry and ask-and-answer will use

**Added:** 2026-11-08 | **Area:** v2-design / voice / ai | **Priority:** P3 (new capability; the app works without it today)

**Status:** open — host adapter live by 2026-11-10; current retest remains open. PR #48 deployment is recorded above; OI-0210 is being scoped and OI-0211 tracks the no-turn voice failure. The following 2026-11-09 pre-live checkpoint is historical, not the current deployment state. **Historical checkpoint:** Ready-for-build gate passed after PR #12 (merge `33bebb9`); GTHO Build implemented the adapter and it merged as Forgejo PR #38, merge `eb04c1973b4621d728f2a9ec760aa70b259f10f8`. Migration 040 not applied; assistant not enabled; GitHub publish held until 040 is live. Stays open until the go-live order completes and Tim confirms the live build stamp. Earlier docs: rewrite PR #6 `7d536cb`; exceptions/PTT PR #7 `e44d641`; voice-to-entry log PR #8 `0b9f21e`; offline audio notes PR #9 `3aada9c`; tap-to-start PR #10 `16bdafd`; step-through PR #11 `e4d5891`; host schema and farm-tool method PR #12 `33bebb9`. Spec: `session_briefs/SESSION_BRIEF_2026-11-08_oi-0195-voice-ai-foundation.md` (gate locks section); `V2_INFRASTRUCTURE.md` §8.3b; `V2_SCHEMA_DESIGN.md` §11.2c.

**Need.** Users should be able to enter farm data by voice with an AI helper instead of typing into small phone fields, and they should also be able to ask questions about farm state through authorized data-grounded read capabilities. Before this filing there was no open item, no `PROJECT_STATUS.md` mention, and no matching code in `src/`, `tests/`, or `supabase/`. The April 2026 sketch in `V2_INFRASTRUCTURE.md` §8 (reviewed 2026-04-12 in `session_briefs/SESSION_BRIEF_2026-04-12_infrastructure-review.md`) has been rewritten as of 2026-11-08 and is no longer current design. The April session brief stays historical. `V2_SCHEMA_DESIGN.md` Domain 11 no longer treats the April transcript/training/script/confidence list as the planned table set. `V2_MIGRATION_PLAN.md` Phase 4 retires the unnamed “Voice field mode (5 checkpoints)” line.

**Slice locked 2026-11-08 (Tim):**

1. Voice/AI is a shared foundation piece first. Write-entry and ask-and-answer are paths that use that piece and follow after it.
2. Both paths are accessed from one push-to-talk interface, not separate screens or buttons for writing versus asking.
3. Write-entry still has an easy check: the normal entry UI populated for review, which the user can confirm or correct by voice. Voice-first entry does not mean skipping review; the stored review card is evidence only.
4. Ask-and-answer is in scope for the product. It will be designed as a path that uses this foundation, not as a separate voice product.
5. A shared module makes sense: one conversation runtime used by GTHO, not folding the general assistant into `feedback-module`. Spoken feedback uses that same assistant and the existing feedback interview contract.
6. The original April 2026 voice/AI docs were reviewed against current practice rather than assumed correct, and rewritten. Haiku, Phi, Gemma, WebLLM, silent training capture, confidence-as-a-gate, the narrow `InferenceAdapter`, `source: 'voice' | 'manual'`, the guided-script library, and the unnamed “5 checkpoints” are superseded, not unlocked remaining design.
7. Incomplete, invalid, interrupted, or abandoned voice or text proposals are kept as recoverable exceptions so the user can intercept and complete them later. Successful confirmed writes become ordinary farm records.
8. Those attempts live in a running voice-to-entry log that can be filtered easily to expose unfinished items. Finished items may remain in that log as history; this is not a silent training or audit capture of every conversation.
9. The push-to-talk control is prominent in field mode (mobile) and is also present on desktop as a floating, movable control that starts at the bottom center. It is one global control and the only voice entry for every intent (Design ruling, 2026-11-09).
10. When voice is used while disconnected, the first release records an audio note rather than requiring a typed first note. That note is an unfinished item in the voice-to-entry log until it can be processed online. Do not promise offline AI parsing or answers; existing manual entry remains available. No on-device model is committed for launch. No extra permission prompt is shown for storing offline recordings on the user’s own device: record them as part of using voice while offline, with playback and delete still available before processing. An offline recording counts as processed, and can be deleted, only after the user confirms a write or filing from that note AND it actually saves durably on the device. Confirmation alone is insufficient. If the attempt is discarded without filing, the recording stays unless the user deletes it. The one-time testing-audio consent popup is separate and remains.
11. Tap once to start listening. The turn ends when the user says “over” or taps the control again; brief pauses do not end it (manual commit, bound 2026-11-09 as T5 with a `server_vad` fallback behind config). Hold-to-talk is not the launch default and may be a later option.
12. The voice-to-entry log opens as a panel from the push-to-talk control. That control shows a count of unfinished items awaiting review.
13. Besides unfinished versus all, the log can be filtered by today and by write, question, feedback, or a separate how-to filter. Today uses capture time. Both the visible finished attempt history and the structured field-mapping/correction record stay 90 days from when the item is finished. Unfinished items stay until finished or discarded.
14. First-slice write wiring covers Move wizard, Place, feeding, treatment and Calving sheet; not an exhaustive scenario catalog. The assistant asks follow-up questions and prompts for required information to complete the entry, then populates the matching normal UI for review. Questions are capabilities grounded in authorized current records, not a hardcoded list. First-slice read coverage is reproductive evidence, open-set assessment/counts and paddock grazing history.

**Constraint already in the calc spec:** `V2_CALCULATION_SPEC.md` says any future voice-input flow that talks about remaining feed must import `getLiveRemainingForMove` from `src/calcs/feed-state.js` rather than recompute it. Carry this into the ask-and-answer path and any write path that mentions remaining feed.

**Out of scope for this item:** implementing paths beyond the first slice; inventing training datasets, guided scripts, question catalogs or confidence-as-a-gate; recreating `CLAUDE.md` or a vendored `project-framework/` copy.

**Host adoption locks (Tim, 2026-11-08):** New items use existing `submissions`; old IDs/history stay. Logical mapping in `V2_SCHEMA_DESIGN.md` §11.2a preserves `type` as source purpose (not bug/request), `priority` as support urgency (not severity), `version` as buildStamp (not contractVersion), and host-only history. Historical missing fields become explicit unknowns now; ask only if reopened, never invent classification or consent. Capture before AI; review before any write or feedback filing. How-to-only Get help stays in the same assistant with a matching doc link and no product filing.

| Shared module | GTHO release pin | Annotated tag peels to | Package version |
|---|---|---|---|
| `Homelab/feedback-module` | `v0.1.3` | `f70d0d7d83a0b56ffdcd2a28375b6f746863fecb` | `0.1.3` |
| `Homelab/conversation-runtime` | `v0.1.1` | `aea11f3cdb137a83f0aecaf38e2e60c9d1ba809a` | `0.1.1` |

These are the independently verified release targets for GTHO adoption; nothing auto-spreads. Older tags are unchanged and are **not** adoption pins: feedback-module `v0.1.2` → `f22b58af728594ee5c59edeb362b17467fe6e549`, `v0.1.1` → `eb7fc8010bf5173549db14382411c6386a7e09f2`, `v0.1.0` → `16a68aa94626eaa9f7f4b49754a6616cd0555af9`; conversation-runtime `v0.1.0` → `1a1d1e7b29680d724755f82384b475f1e4b6601f`.

Chief of Staff owns both shared contracts; GTHO is first adopter, not owner. Shared implementations are released; the GTHO adapter is implemented on Forgejo main (PR #38, 2026-11-09). Do not grow shared behavior here. First backend is a Supabase Edge Function; xAI is current choice but replaceable.

Physical host artifact schema and draft/checkpoint obligations are specified in Domain 11 §11.2a–b. Keep spoken interview audio during early testing with consent asked once per tester per operation; stop keeping new testing audio after testing. Decide collected-audio disposal at testing end. After testing retain transcript, review card and structured log without audio; both finished log and mapping/correction record stay 90 days from finished time. This host lock differs from shared permanent mapping-record language and does not amend the CONTRACT.

**Still deferred (non-blocking; the slice ships without these):**

- Scheduled 90-day cleanup runner (the callable cleanup RPC ships).
- Billing UI.
- Operation-owned billing.
- Get-help doc links (`matchingDoc` returns `undefined`).
- xAI usage reconciliation.
- Bot pickup of filed feedback.
- Disposal of already-collected testing audio at testing end.
- Later-rollout consent, to be decided when there are more users than Tim and a friend.
- Backend-authorized backup/recovery path for the excluded server tables.

**Final host locks (2026-11-08).** Host-adapter design was specified on 2026-11-08 (implemented later as PR #38). Physical table/column designs are in `V2_SCHEMA_DESIGN.md` §11.2a–b; farm-tool method and launch wiring are in `V2_INFRASTRUCTURE.md` §8.3a. Match intent to an existing UI, use its required/optional fields as prompts, clarify missing/uncertain data, populate that UI, and save only through existing entity `validate()` and write paths after confirmation. Corrections update the same fields, create an immutable revision, invalidate prior confirmation and require a new one. Review-card records are evidence, not a separate voice-only form.

The first-slice write attachments are Move (full-event/scoped+remaining/scoped+last, including its feed/post-graze prompts, zero-write conflict preflight and current-window recheck), Place for no-current-placement groups, feeding, treatment and Calving. Remaining-feed figures use `getLiveRemainingForMove`. Required/optional fields, live stillbirth behavior and date-only UI defaults follow the linked field-set table; no invented inventory writes or medicine/dose. New write kinds attach by the same method. Questions remain capabilities, not an utterance catalog, per-question script or exhaustive scenario list: interpret against authorized current data and real UI/entity contracts, clarify when unsure, and do not turn missing evidence into a definitive negative. First reads cover reproductive evidence, the open set/count and paddock last-grazed evidence.

Open is a data definition: active (not culled) female, cow or heifer class, `confirmed_bred === false`; calves are excluded. The same set defines counts and named-animal assessment; males and inactive animals are not open cows. Defining the set was necessary because `confirmed_bred` is NOT NULL DEFAULT false and the default unchecked box alone would include calves. Edit Animal writes it (OI-0099); every path creating a dam’s `animal_calving_records` row must now clear it, including normal Calving, voice through the existing save and calf-to-dam linking. Done: live Calving and calving-sync clear it (verified in the PR #38 review, 2026-11-09). No separate confirmed-open column.

Submissions keep IDs/history, purpose `type`, build `version` and support `priority`; dedicated nullable shared-fact columns, `submission_field_states` and ordered `submission_repro_steps` supply the additive physical extension. New-filing completeness is adapter contract validation; historical new facts remain NULL/unknown and are asked only on reopening. Operation-scoped conversation/turn/proposal/revision/mapping/review/confirmation/checkpoint/attempt/execution/consent/audio/offline-note tables are specified in Domain 11; typed mappings are drafts, not shadow farm tables or a JSONB bag. Execution tracks local save, queued sync, server acknowledgement and feedback handoff separately. CP-55/CP-56 serialization includes the new tables/additive columns like existing submissions, without implying audio-byte backup, except the seven server-authoritative tables and `assistant_restore_fences` (backup exception below).

Finished attempts and their mappings/corrections expire 90 days from finished_at; today uses captured_at. Unfinished attempts stay until finished/discarded; discarded attempts stay until user deletion. Cleanup does not cascade into ordinary farm records, retained review evidence/transcripts, testing audio or discarded offline recordings. Offline audio becomes processed/deletable only after confirmation AND a successful durable local write/filing save; confirmation or discard alone does not delete it. Playback/user deletion before processing remain, with no extra device-storage prompt. Testing consent is separate. The host 90-day mapping lock differs from the shared conversation-runtime CONTRACT’s permanent mapping-record language; neither shared CONTRACT changes and reconciliation is not claimed.

Familiarization is runtime grounding in live UI/entity contracts and user corrections during populated-UI review. Early testing audio uses the locked consent popup (once per tester per operation); no silent training capture, fine-tuning promise or new ML pipeline. How-to-only Get help stays in the same assistant with a matching doc link and no product filing. Audio storage is locked in the gate locks below (P8, P9). Deferred items are listed below.

**Ready-for-build gate locks after PR #12 (2026-11-09).** Full text in the brief’s gate-locks section and `V2_INFRASTRUCTURE.md` §8.3b; summary here.

- *Earlier post-PR-#12 locks (Tim):* createHash through a Vite alias of `node:crypto` to an `@noble/hashes` shim, importing pinned feedback-module `src/index.js` exactly (no vendor edit, no `itemRevision` rewrite; escalate for a pinned release if hashes cannot match). Pins feedback-module v0.1.3 (`f70d0d7d`, item contract 0.1.2) and conversation-runtime v0.1.1 (`aea11f3c`) as in-repo vendor copies with `vendor/pins.json` hashes. Backup exception: the seven server-authoritative tables plus `assistant_restore_fences` are outside browser CP-55/CP-56 (testing scope). Restore fence: membership-checked SECURITY DEFINER prepare/finish/abort; refuses a conflicting restore before anything destructive. Billing: no blanket policy seed; caps 30 requests per 10 minutes, 2000 per month, 600 audio minutes per month as policy params.
- *Tim’s gate locks:* P1 realtime voice only listens and speaks, the server runtime decides. P2 testing on the live app, limited to our operations, review before every save. P3 operation allowlist `GTHO_ASSISTANT_OPERATIONS` (403 before reserve, control hidden). P4 10-minute voice session cap. P5 text model `grok-4.20-0309-non-reasoning` as a secret; switch to a dated reasoning model if data answers fall short; app code computes data answers. P6 `grok-voice-3.0`, voice Eve, reasoning none. P7 declining testing-audio consent still allows voice, no audio kept. P8 private bucket `assistant-testing-audio` via signed upload. P9 offline voice notes ship now (IndexedDB, 3-minute cap, transcribed online and reviewed before saving, deleted only after a confirmed write or filing saves locally). P10 feedback is handed off once the server has the `submissions` row. P11 Tim approves applying 040 live, creates the xAI key and flips the enable flag. P12 central usage view for Tim only (`GTHO_BILLING_CONTROL_USERS`), caps unchanged. Unknown usage after an xAI timeout or failure keeps the assistant usable, counts once against request caps, is never recorded as zero and is listed unreconciled; a failure before any provider fetch is a measured zero (Design).
- *Design-filled (Tim 👍):* a second tap also ends a voice turn, like “over”. Consent copy: “During early testing, GTHO can keep recordings of what you say to the assistant so we can improve it. Keep my recordings? You can still use voice if you say no.” Buttons “Keep recordings” / “Don't keep”; asked once per tester per operation.
- *Design technical bindings T1–T13:* client-apply handshake via `gtho-assistant-apply`; `maxReadRounds` 3 and `maxBodyBytes` 65536; 25 s provider timeout over the whole request; 60 s client secret with subprotocol and 3 retries; `turn_detection` null with manual commit; worst-case voice settlement at token issue; JWT via `auth.getUser` with membership or checked `X-GTHO-Operation`; CORS from `GTHO_ASSISTANT_ORIGINS`; one pinned Postgres driver; server-side `getAll`; `routeDestination` filing and `matchingDoc` undefined; `earlyTesting` from a secret with the client writing the consent row; eight secrets, 503 unless all present and `ENABLED=true`, no `latest` models, PWA flag `VITE_GTHO_ASSISTANT=1` with a flag-off build shipping no assistant or feedback-module code, pinned Supabase CLI.
- *Design rulings:* one global push-to-talk is the only voice entry (no Talk button on the Assistant sheet); exact matching after deterministic normalization (spoken numbers to digits), no fuzzy matching; moves follow existing UI launch semantics; fallback question is a device-local host event outside the model transcript (no 040 amendment); field hints from sheet field definitions; `voice_entry_attempts` lifecycle and filters per `V2_SCHEMA_DESIGN.md` §11.2b; retry chains ruling (a); ruling (b) duplicated replay turn in the vendor transcript raised with Chief of Staff, no library change; ruling (c) device-local preview fallback accepted.

**Historical go-live order (2026-11-09; not the current deployment checkpoint):** (1) Tim approves applying 040 live; GTHO Build applies and verifies. (2) Secrets: Tim creates `XAI_API_KEY`; the other seven are set, `GTHO_ASSISTANT_ENABLED` not yet `true`. (3) GTHO Build deploys the functions with the pinned Supabase CLI. (4) Smoke tests, including the live unknowns. (5) Tim flips `GTHO_ASSISTANT_ENABLED=true`. (6) The flag-on PWA lands; the GitHub publish needs Tim’s separate approval and must not happen before 040 is live. State 2026-11-09: `XAI_API_KEY` reported set by Tim (via Orchestrator, not verified by Design); the other seven secrets not set; 040 not applied.

**Open live unknowns (verify at smoke time):** whether `client_secrets` accepts `session`; whether transcription streams with VAD null; the realtime transcription model name `grok-transcribe` (`realtime.js:60`); reusing the token across connection retries; the operation timezone is set (else `billing-calendar-timezone-required`, 040 :902); the Supabase plan wall clock; the pooler behind `SUPABASE_DB_URL`; CLI bundling of `../../../vendor` imports.

**Accepted follow-ups (non-blocking nits):** a turn with several provider calls counts as more than one request; `acknowledged_handoff` is checked only at apply time; noise in the unreconciled view after a successful provider call.

**Acceptance criteria:**

- [x] Foundation brief names what the shared piece is responsible for versus what each path owns, without inventing implementation.
- [x] One push-to-talk interface is specified enough that Build would not have to guess where it lives or how it is used for both paths.
- [x] Follow-on items (or brief sections) exist for the write-entry path and the ask-and-answer path, each depending on this foundation.
- [x] April §8 is rewritten to current practice (Haiku-era stack removed as architecture; leftover history only in the superseded-sketch section and the April 12 session brief).
- [x] No code in this item until the foundation is design-locked and handed to GTHO Build. (Gate passed and handed after PR #12; implemented as PR #38.)
- [ ] Migration 040 applied live with Tim’s approval and verified (`schema_version = 40`).
- [ ] Go-live order completed, smoke tests pass including the live unknowns, and Tim flips `GTHO_ASSISTANT_ENABLED`.
- [ ] GitHub publish approved by Tim after 040 is live, and Tim confirms the header build stamp.

**CP-55/CP-56 spec impact:** Additive normalization changes the submissions backup shape when implemented: preserve IDs/history/build stamps and explicit unknowns on older-backup import. New operation-scoped artifact tables and additive submissions columns join the existing serialization set like submissions (opaque references do not back up audio bytes); see `V2_MIGRATION_PLAN.md` §5.3 impact note. Exception (Tim, 2026-11-09, testing scope): the seven server-authoritative tables and `assistant_restore_fences` are excluded from browser CP-55/CP-56, and CP-56 runs the restore fence before anything destructive (`V2_MIGRATION_PLAN.md` §5.3). The 2026-11-09 checkpoint recorded migration 040 (PR #38) on Forgejo main and not applied; this is historical, not a claim about the current live schema. Live migration-history verification remains outstanding in this docs pass.

**Related:** `V2_INFRASTRUCTURE.md` §8 (rewritten 2026-11-08); `V2_SCHEMA_DESIGN.md` Domain 11 future-schema note; `V2_MIGRATION_PLAN.md` Phase 4 voice line; `session_briefs/SESSION_BRIEF_2026-04-12_infrastructure-review.md` (historical); `V2_CALCULATION_SPEC.md` remaining-feed reader rule.

**Origin:** 2026-11-08. Tim asked GTHO Build to summarize a voice/AI data-entry thread and hand it to GTHO Design. Independently verified on Forgejo main at `0bcc3b7` before filing. Original-docs rewrite later landed as Forgejo PR #6, merge `7d536cbb152a732e012b0a301279eb37f8b32b90`. Recoverable exceptions and push-to-talk placement landed as Forgejo PR #7, merge `e44d641b3b4e54c8d909005498767b124285a18c`. The voice-to-entry log landed as Forgejo PR #8, merge `0b9f21e8de55280b63966f3aa6b3d0947fad4213`. Offline audio notes landed as Forgejo PR #9, merge `3aada9cc77ce5ab94c0202dcd1fc17ea462efac4`. Tap-to-start listening landed as Forgejo PR #10, merge `16bdafd0c980433c265caaa3c08b06e0cb865365` (all verified on the writer 2026-11-08).

---

### OI-0190 — Editing a destination event's start datetime should prompt to cascade the matching source-side close timestamps; today the link silently breaks

**Added:** 2026-06-24 | **Area:** v2-build / events / event-start / detail | **Priority:** P2 (workaround exists once OI-0188 ships — open the source event and edit its windows manually; this OI removes the manual round-trip and surfaces the link explicitly)

**Status:** open — DESIGN REQUIRED, depends on OI-0188 for the alternative remediation path

**Bug.** When the move wizard executes, source-side `dateLeft` / `dateClosed` and destination-side `dateJoined` / `dateOpened` are mirrored at write time (`dateOut == dateIn` unless the user touched the destination input — `src/features/events/move-wizard.js:190-203`). Once written they're decoupled. Editing the destination event's start via `setEventStart` (`src/features/events/event-start.js:155`) updates only the destination's earliest child window. The source's matching close timestamps don't move, leaving a 1+ day gap in the timeline.

Live repro (Tim's G-5 → K-5): wizard accepted tomorrow's date as `dateOut`. Tim corrected K-5's start to today via the hero-line date edit. G-5 still shows the group leaving tomorrow. Nothing in the app reconciles them, and (per OI-0188) there's no UI path to correct G-5 directly.

**Fix (design — cascade prompt with three buttons).**

1. **Trigger:** any call to `setEventStart(eventId, newDate, newTime, opts)` where `event.sourceEventId != null`.

2. **Detection of cascade-eligible source-side windows** (pure function, isolatable + unit-testable):
   - `event_group_window` rows on source where `groupId` matches a destination GW's `groupId` AND `(dateLeft, timeLeft) == (oldDestStart.date, oldDestStart.time)`.
   - `event_paddock_window` rows on source where `(dateClosed, timeClosed) == (oldDestStart.date, oldDestStart.time)`.
   - Match on the OLD destination start because that's the wizard-time link. If source-side has already drifted independently, no auto-cascade — show soft warning instead.

3. **Prompt copy** when cascade targets exist:
   > "Update [Source Event Name] too?
   > [Group A] left [Source] on [old date]. Updating [Dest] to [new date] will leave a gap. Update [Source]'s leave time to match?"
   > [Update both] [Just this event] [Cancel]

4. **Validation before any write.** Validate every proposed cascade write against the entity validators (`event_group_window.dateLeft >= dateJoined`, `event_paddock_window.dateClosed >= dateOpened`). If any fail, surface specific copy ("[Group A] joined [Source] on May 3 — can't set their leave date to May 2") and abort the entire edit including the destination. No partial commit.

5. **Application:** if user picks "Update both" and validation passes, write destination first (existing `setEventStart` behavior), then iterate cascade targets and update each via the entity update path. If "Just this event," write destination only and silently skip cascade. If "Cancel," nothing writes.

6. **Funnel all event-start edits through `setEventStart`.** `src/features/events/edit-paddock-window.js` and `src/features/events/edit-group-window.js` currently write directly to a window. If the window being edited is the event's earliest opening (detect via `getEventStartFloorExcluding` returning null, or a floor later than the proposed new date), route the write through `setEventStart` so the cascade-prompt logic fires consistently — don't duplicate the detection in three places.

**Edge cases worked through (none block the design):**

- **Source drifted independently** (source close no longer matches old destination start) → no auto-cascade. Soft warning shown but cascade not offered.
- **Source has multiple GWs (scoped move, others still on source)** → cascade only the GWs whose `groupId` matches a destination GW. Other open GWs on source untouched.
- **Source has sub-moves on the same paddock** → don't touch sub-move PWs. Their `dateOpened` / `dateClosed` are independent of the parent close. Schema permits sub-move close after parent close (no validator violation), though display oddities possible — flag for audit page later, out of scope here.
- **Destination has no `sourceEventId`** (place flow, root event) → no cascade prompt; existing `setEventStart` flow unchanged.
- **Editing destination start FORWARD in time** → same logic. Cascade pushes source close forward. Could overlap with later events' starts on the source-side chain, but those events live on the destination's downstream chain, not the source — so no conflict. Caller (user) responsible for noticing.

**Side effects of cascade — verified non-breaking:**

- Feed deliveries on source dated after new `dateLeft`: stay associated with source event, no validator change. Display oddity ("delivered after close"), tolerable.
- DMI bars: source's DMI for the gap day disappears, destination's DMI for that day appears. Correct semantics.
- Rotation calendar: source event range shrinks (or expands) by the cascade delta. Correct.
- Recovery window for source paddock: starts one day earlier (or later). Correct.

**Files:** `src/features/events/event-start.js` (cascade detection + apply, accept new `opts.confirmCascade(sourceInfo)` callback), `src/features/events/detail.js` (hero-line callback wiring), `src/features/events/edit-paddock-window.js` and `src/features/events/edit-group-window.js` (route earliest-window edits through `setEventStart`), `src/i18n/locales/en.json` (prompt copy keys), `tests/unit/events/event-start.test.js` (existing test file — add cascade cases).

**Acceptance criteria:**

- [ ] `detectCascadeTargets(eventId, oldStart, newStart)` is a pure function in `event-start.js` returning `{ groupWindows: [...], paddockWindows: [...] }`. Unit tests cover: no-source (returns empty), matched tie (returns targets), drifted-source (returns empty), scoped-move (returns only matching groupId GWs).
- [ ] `setEventStart` accepts `opts.confirmCascade(sourceInfo) → 'both' | 'dest-only' | 'cancel'`. When omitted, behavior is identical to today (no cascade — preserves callers that haven't been wired yet).
- [ ] Validation runs against ALL cascade targets before any write; first validator failure aborts the entire operation including the destination.
- [ ] Live-repro test (Tim's G-5 → K-5 sequence): wizard with wrong date, hero-line correction on destination, assert prompt appears, accept "Update both," assert both sides consistent post-write.
- [ ] Soft-warning test: pre-edit source's `dateLeft` independently, then edit destination — assert no auto-cascade prompt, only the drift warning surfaces.
- [ ] Validator-rejection test: try to cascade a `dateLeft` before source's `dateJoined` — assert specific error shown, neither side updated.
- [ ] `edit-paddock-window.js` and `edit-group-window.js` route earliest-window edits through `setEventStart` (regression test: editing the earliest window via either dialog triggers the cascade prompt for an event with a `sourceEventId`).

**CP-55/CP-56 spec impact:** None — cascade is a write-pattern over existing columns; no schema, column, JSONB, or migration change.

**Related:** OI-0117 / OI-0133 (derive-on-read doctrine — same "two stored facts for one truth" smell, but here the right fix is "keep them tied with explicit cascade" rather than "derive one from the other," because the source-side close is genuinely independent data once the user starts editing it). OI-0188 (closed-event access — provides the manual fallback when this cascade isn't offered or is declined). OI-0162-C (move-wizard idempotency — refuses to re-run the wizard on a closed source; this OI handles the correction path that OI-0162-C closes off).

**Origin:** 2026-06-24 cowork session; live repro on Tim's G-5 → K-5 sequence where the wizard accepted tomorrow's date and the hero-line correction on the destination silently left the source-side close at the wrong date.

---

### OI-0188 — Closed events have no entry point in the UI; data correction on a closed event is impossible without dev tools

**Added:** 2026-06-24 | **Area:** v2-build / events / navigation / list-view | **Priority:** P1 (correction blocker — every common post-close fix requires the closed-event detail page, and there is no path to it from anywhere in the app)

**Status:** open — DESIGN REQUIRED, narrow scope

**Bug.** There is no path in the UI to reach a closed event's detail page. Three blockers stack:

1. No `#/event/:id` route exists. Event detail is sheet-only (`openEventDetailSheet` in `src/features/events/detail.js:71`).
2. The only call to `openEventDetailSheet` is from active dashboard cards (`src/features/dashboard/index.js:1244`). Closed events don't render dashboard cards.
3. The events log on `#/events` does list closed events (the filter dropdown has an explicit "closed" option, `events-log.js:48`), but item `onClick` is `navigate('#/events')` — the same screen. No drill-in (`src/features/events/list-view/events-log.js:151`).

**Why now.** Tim hit this trying to fix G-5's leave date after the move-wizard mirror went stale (see OI-0190). The common correction needs — wrong move date, wrong post-graze observation, late feed delivery on a closed event — all require the closed-event detail page. Today the only path is direct Supabase edits.

**Fix (design).** Minimum viable: wire `events-log` item `onClick` to call `openEventDetailSheet(event, operationId, farmId)`. The detail sheet already handles closed events — `isActive = !event.dateOut` at `detail.js:525` gates which controls are enabled, not which sections render. operationId / farmId are derivable from the event row.

Stretch (defer if it complicates the sheet lifecycle): add a real `#/event/:id` route for stable URLs, browser-back support, and Dev Mode audit deep-linking.

**Files:** `src/features/events/list-view/events-log.js` (onClick wire-up), possibly `src/features/events/detail.js` (verify no active-only assumptions in render paths).

**Acceptance criteria:**

- [ ] Tapping any item in `events-log` opens the event detail sheet for both active and closed events.
- [ ] Closed-event detail renders all sections: pre-graze, post-graze, paddocks, groups, feed entries, DMI bars.
- [ ] Edit controls that apply to closed events (group window dateLeft, paddock window dateClosed, feed entry edits) are usable on a closed-event detail.
- [ ] Action controls that don't apply to closed events (Sub-move, Move, Feed check) remain disabled with the existing `isActive` guard at `detail.js:525`.
- [ ] Existing events-log filter test still passes.

**CP-55/CP-56 spec impact:** None — pure navigation wire-up; no schema, column, JSONB, or migration change.

**Related:** OI-0162-C (refuses to re-run wizard on a closed source — correct guard but leaves no remediation path; this OI is the remediation path). OI-0190 (closed-event detail is the manual fallback when the cascade prompt isn't offered or is declined).

**Origin:** 2026-06-24 cowork session; surfaced during Tim's K-5 / G-5 reconciliation when no in-app path existed to correct G-5's leave date.

---

### OI-0156 — CP-55 / CP-56 spec catch-up for new persisted fields surfaced during 2026-05-03 schema-doc reconciliation (event_feed_entries.entry_type / destination_type / destination_event_id from migration 023, and the groups.archived_at upgrade from migration 024)
**Added:** 2026-05-03 | **Area:** v2-build / backup / export-import / spec | **Priority:** P2 (CP-55 export and CP-56 import are the round-trip safety net; new persisted fields that aren't in the export spec round-trip silently as data loss when a backup is exported/imported across versions). Not a hold; CP-55/CP-56 specs and code already exist — this is a catch-up edit, not net-new design.

**Status:** open — DESIGN REQUIRED, narrow scope. Surfaced 2026-05-03 during Reconciliation Session A (RECONCILIATION_PLAN_2026-05-03 SCH-3) when the schema doc was updated to document the SP-10 columns added in migration 023. Per the export/import sync rule (`CLAUDE.md` "Export/Import Spec Sync Rule"), every new persisted field must be flagged at the time of the schema change with what needs to be added to the CP-55 export payload and what migration rule CP-56 needs so older backups still import. The schema doc updates landed without confirming the CP-55/CP-56 specs were also updated — this OI closes that gap.

**What needs verifying / adding:**

1. **`event_feed_entries.entry_type`** (text NOT NULL DEFAULT 'delivery', migration 023 / SP-10):
   - Verify CP-55 export serializes the column for every row.
   - CP-56 must default to `'delivery'` when reading backups from `schema_version ≤ 22` (matches the migration's DEFAULT). Older backups have no removal rows so the default is safe.

2. **`event_feed_entries.destination_type`** (text NULL, migration 023 / SP-10):
   - Verify CP-55 export serializes (NULL is fine).
   - CP-56 reads as NULL when missing from older backups — no transform needed.

3. **`event_feed_entries.destination_event_id`** (uuid FK → events ON DELETE SET NULL, migration 023 / SP-10):
   - Verify CP-55 export serializes the FK.
   - CP-56 reads as NULL when missing from older backups. **Restore-order note:** events must be inserted before event_feed_entries (already the case per V2_MIGRATION_PLAN.md §5.3a). Self-FK to events is fine because event_feed_entries.event_id already requires the events table to be present.

4. **`groups.archived_at`** (timestamptz NULL, migration 024 / SP-11):
   - Verify CP-55 export serializes the timestamp.
   - CP-56 must handle two backward-compat cases for older backups:
     - `schema_version ≤ 23` backups have neither `archived` nor `archived_at` — read both as NULL → row is active.
     - `schema_version = 24-ish` backups (post-archived but pre-migration-024-rename) might have `archived boolean` — if `archived = true`, set `archived_at = updated_at` (matches the migration's UPDATE clause); if `archived = false`, leave `archived_at = NULL`.

5. **`farm_settings.bale_ring_residue_diameter_cm`** (numeric NOT NULL DEFAULT 365.76, migration 027 / OI-0111):
   - Already documented in V2_SCHEMA_DESIGN.md change log entry 2026-04-18 with explicit BACKUP_MIGRATIONS[26] rule. **Verify** the CP-55/CP-56 spec captures it; if not, add to this OI as a fifth bullet.

**Acceptance criteria:**

- [ ] CP-55 export spec lists all four columns above (`entry_type`, `destination_type`, `destination_event_id`, `archived_at`).
- [ ] CP-56 import spec has the four migration rules above for `schema_version` ≤ 22 / ≤ 23 / ≤ 24 backups respectively.
- [ ] `BACKUP_MIGRATIONS` chain in `src/data/backup-migrations.js` has matching entries; each entry sets `b.schema_version` to the next version (no-op rules are fine if the data shape doesn't need transformation).
- [ ] A round-trip test in `tests/unit/cp55-cp56.test.js` (or wherever the CP-55/CP-56 unit tests live) covers: export an operation with at least one `removal` row, an event-to-event transfer, and an archived group → import the backup → assert all four fields round-trip identically.
- [ ] Migration 027's bale-ring rename verified — if not already in the round-trip test, add a case.

**Files likely affected:**

- CP-55 spec: probably `github/issues/CP-55_*.md` or wherever the export spec lives.
- CP-56 spec: same area.
- `src/data/backup-migrations.js` — add or verify rules for migrations 023, 024, and 027.
- `tests/unit/` — round-trip test extension.

**Origin:** RECONCILIATION_PLAN_2026-05-03 — Session A (schema doc) flagged this as the export-sync follow-up. Per the reconciliation plan: "After SCH-3 + SCH-4 land, add a single new OPEN_ITEMS entry: 'CP-55/CP-56 spec catch-up for new persisted fields from reconciliation'."

**Related:**

- **Migration 023** (SP-10 §8a Move Feed Out) — added the three event_feed_entries columns.
- **Migration 024** (SP-11 Part 3 / OI-0090) — replaced `groups.archived` boolean with `archived_at` timestamptz.
- **Migration 027** (OI-0111) — renamed `bale_ring_residue_diameter_ft` → `_cm`. Already has explicit BACKUP_MIGRATIONS rule per its 2026-04-18 change log entry; verify only.
- **CLAUDE.md "Export/Import Spec Sync Rule"** — the doctrine this OI exists to enforce.
- **V2_SCHEMA_DESIGN.md §3.3 + §5.4** — updated 2026-05-03; both now reference CP-55/CP-56 impact in their design-decision sections.

---

#### Track A — Audit page render-yielding (Phase 1 DESIGN LOCKED)

**Files:** `src/features/dev-mode/audit.js`.

**Locked design:**

1. **Yield between sections.** `renderEventAudit` already calls seven section renderers sequentially (`renderAuditHeader` → `renderEventHeader` → `renderTimeline` → `renderPaddockWindowBlocks` → `renderEventLevelFeedRecords` → `renderEventCalcCards` → `renderDmiBars` → `renderStoreSupabaseDiff`). Insert `await new Promise(r => setTimeout(r, 0))` between each section so Chrome can pump events. Wrap `renderEventAudit` as `async`. The unit toggle's `onClick` already calls `renderEventAudit(...)` — make that an `async` arrow too.
2. **Cap DMI-8 daily breakdown to most-recent 30 days** behind a "show all (N days)" disclosure. The auto-expand-on-needs-check / no-pasture-data behavior stays — but a long-running event with 60+ days and zero anomalies should not render 60+ table rows on the assumption that the user wants to scroll them. The `<details>` is the pattern; just add a child `<details>` for the older rows.
3. **Render paddock-window blocks one at a time with a yield between each.** `renderPaddockWindowBlocks` already loops over windows; convert the loop to `for (const pw of paddockWindows) { renderOnePw(...); await new Promise(r => setTimeout(r, 0)); }`. For events with three or more open paddock windows (Tim's strip-graze pattern), this is the difference between "freeze for 3 seconds" and "scroll-builds-as-you-watch."
4. **No O(n²) sweep this round.** The `.find()` inside `.filter()` patterns are slow but not the bottleneck — the bottleneck is the synchronous render holding the main thread. Phase 2 candidate (deferred): replace per-row `allAnimals.find(a => a.id === m.animalId)` with a precomputed `Map`-by-id at the top of `renderGroupWindowSubBlock`. Worth doing eventually; not in OI-0150's scope.

**Acceptance criteria — Track A:**

- [ ] `renderEventAudit` is `async`; awaits `setTimeout(r, 0)` between every two top-level sections.
- [ ] `renderPaddockWindowBlocks` yields between paddock windows.
- [ ] DMI-8 daily breakdown caps at 30 most-recent days unless the user explicitly expands the older-days `<details>`.
- [ ] Manual repro on Tim's G-event (`fb407a55-...`): page builds incrementally, no Chrome "Page unresponsive" banner even on cold load, even with three open paddock windows.
- [ ] No regression on the existing audit-page unit tests in `tests/unit/dev-mode/audit-*.test.js` — adapt them to `async` if needed.

---

#### Track B — Dev/logs viewer hardening (Phase 1 DESIGN LOCKED)

**Files:** `src/features/dev-mode/logs.js`.

**Locked design:**

1. **Debounce the search input** at 250ms. Replace the existing `onInput` handler with a debounced wrapper. Standard pattern — small inline helper, no new util file required.
2. **Lazy-render each row's `<pre>` block on first `toggle`.** Replace the unconditional `row.appendChild(el('pre', ..., [text(JSON.stringify(...))]))` with a `toggle` listener that builds the `<pre>` the first time the disclosure opens, then memoizes via a `data-built` attribute. Closed rows pay nothing.
3. **Lower `FETCH_LIMIT` to 200 by default; add a "Load more" button** that fetches the next 200 with an `lt('created_at', oldestSeen)` cursor. The CSV export still operates on the currently-fetched set; document that in the button's tooltip ("Exports loaded rows only").
4. **Move filter passes off the keystroke path** — `applyFilters()` already runs synchronously per keystroke; the debounce in (1) gates this. No further memoization required at this row count.
5. **No virtual scrolling.** Phase 2 candidate. With 200-row pages and lazy `<pre>` rendering, virtual scroll is overkill until track C drives real volume.

**Acceptance criteria — Track B:**

- [ ] Search input debounced at 250ms (assert via fake-timers unit test).
- [ ] Closed `<details>` rows render with no `<pre>` child until first `toggle` event; verified by `querySelectorAll('details:not([open]) pre')` returning 0 in the DOM.
- [ ] Default fetch is 200 rows; "Load more" button pages with `lt('created_at', oldestSeen)`.
- [ ] CSV export still operates on the currently-loaded rows; tooltip documents the scope.

---

#### Track C — Wire `logger` buffer → `app_logs` (Phase 1 DESIGN LOCKED)

**Files:** `src/utils/logger.js`, `src/data/store.js` (or new `src/data/log-flush.js`), `src/main.js`.

**Locked design:**

1. **Add `flushLoggerBuffer()` in a new file `src/data/log-flush.js`.** Reads `logger.getBuffer()`, batch-inserts each entry as an `app_logs` row via `supabase.from('app_logs').insert(rows)`, decorates with `user_id` (from `getUser()?.id`), `operation_id` (from `getOperation()?.id`), `session_id` (generate once at boot, persist in `sessionStorage`), `app_version` (from build constant), on success calls `logger.clearBuffer()`. On failure (offline, RLS denial, network) leaves the buffer intact for next attempt — the buffer's existing 200-cap discipline is fine; entries that overflow before next flush were already going to drop on the floor pre-OI-0150.
2. **Trigger the flush in three places:**
   - On `visibilitychange` to hidden — opportunistic flush before the tab is backgrounded. Use `navigator.sendBeacon` if buffer is small enough; otherwise normal insert (errors here are already-quiet errors and shouldn't cascade).
   - On `pagehide` (better than `beforeunload` for cleanup; covers tab close, navigation away, browser quit). Same `sendBeacon` if available.
   - On every successful `pullAllRemote()` completion — opportunistic, runs piggyback on the sync-event path. No new triggers required.
3. **Boot-time session id.** In `src/main.js` boot, generate `crypto.randomUUID()` and stash in `sessionStorage` under `gtho_session_id`. Logger entries pull this when bufferEntry runs (small change in `createEntry`). One session id per browser session — useful for grouping a user's errors in the viewer.
4. **No realtime subscription.** Phase 2 candidate. The flush triggers above cover the "I want to see what happened in my last session" use case; if Tim wants to watch errors in real time he can refresh the dev/logs screen.

**Acceptance criteria — Track C:**

- [ ] After triggering an error in the app (any `logger.error(...)` call), the entry appears in `app_logs` for the current user within ~one visibility-change cycle (or immediately on `pagehide`).
- [ ] `logger.getBuffer()` returns 0 entries after a successful flush.
- [ ] `session_id` populated and consistent across all rows from one browser session; new session id on cold boot.
- [ ] RLS denial / offline failure leaves the buffer intact; no data loss until the 200-entry cap.
- [ ] Trace Tim's existing 1 row in `app_logs`: query `select id, user_id, source, message, app_version, created_at from app_logs where user_id = auth.uid()` and document the origin in the OI close-out (manual SQL insert / migration / unknown). If origin is unknown, that row stays as a curiosity; not blocking.

---

**Schema change:** NONE for any track (table + entity already exist; track C adds writes to existing columns).

**CP-55/CP-56 impact:** NONE — `app_logs` is already excluded from `BACKUP_TABLES` per `src/data/backup-export.js:15`. Track C just starts populating it; backup format unchanged.

**Architectural notes:**

- **Tracks A and B are the "Dev Mode is desktop-only" rule paying off.** Per Tim's `feedback_dev_mode_desktop_only` memory, the audit page and dev/logs viewer are explicitly not phone-targeted — they're deep-dive surfaces. The render-yielding fix here is desktop-targeted (yields between sections, not per row); on mobile the hangs were never reported because mobile tabs get killed by iOS aggressively and never accumulate enough state to surface the bottleneck. Same drift-blind-spot family as OI-0141's "desktop tabs go stale" — desktop-specific failure modes don't show in mobile-only field testing.
- **Track C closes a "viewer reads, no writer" gap that's structurally similar to OI-0050.** OI-0050 was "writer writes, no Supabase column"; OI-0150-C is "Supabase column, no writer." Same diagnostic blind spot — UI works because errors render to console, but the persistence layer is dead. The honest framing is "we built half the feature." The fix is the other half.
- **None of the three tracks block field testing.** OI-0149 is the only thing currently making the app feel broken; OI-0150 is the follow-on that hardens the diagnostic surface area Tim now uses to reason about the app.
- **PLUGIN IMPROVEMENT candidates inline:**
  1. "When building a viewer over a Supabase table, ship the writer in the same OI" — applies to any `app_logs`-style observability surface. Worth a row in IMPROVEMENTS.md.
  2. "Default-debounce keystroke-to-render handlers in dev-mode surfaces; cheap and there's no reason not to." Possibly a Cowork plugin lint rule.

**Spec file:** Body of this OI is the Phase 1 spec for all three tracks. Thin pointer at `archive/github/issues/GH-51_OI-0150_dev-mode-hardening-sweep.md` to be filed when Claude Code picks this up.

**Hold condition:** **Do not start OI-0150 implementation until OI-0154 has shipped and Tim has run at least one full day of normal app use without a hang.** Hold condition shifted OI-0149 → OI-0151 → OI-0152 → OI-0153 → OI-0154 across the same 2026-05-03 diagnostic session — five sequential ships exposing latent bugs underneath each prior fix: OI-0149 (paint-first) → OI-0151 (batch/microtask coalesce) → OI-0152 (snapshot-before-iterate) → OI-0153 (header surgical update, not destructive rebuild) → OI-0154 (sidebar / bottom-nav active state on hashchange). OI-0154 is the JS chain's bottom; OI-0155 is a pure-CSS follow-on that doesn't reset the field-test clock. OI-0150 is the polish on top of all five. Filing held so the diagnostics captured by this morning's session do not get lost.

**Related:**

- **OI-0149** (open, Phase 1 DESIGN LOCKED, this session) — load-bearing parent. OI-0150 holds until OI-0149 ships clean.
- **OI-0141** (closed 2026-05-01) — grandparent. Established the "honest sync indicator" doctrine; OI-0150-C extends it ("honest log surface").
- **OI-0145 / OI-0138** (open) — the audit page restructure OI-0150-A modifies. OI-0150-A's render-yielding does not change the audit page's structure or content; it only makes the existing render incremental. OI-0145 owns layout; OI-0150-A owns timing.
- **OI-0050** (closed) — same "viewer reads, writer absent" diagnostic blind-spot family as OI-0150-C.
- **OI-0103 / OI-0106** (closed) — same "fix one bug, surface a cousin" pattern; OI-0150 is OI-0149's cousin.

---

### OI-0144 — Calc registry incomplete: register `days-on-pasture`, cost calc(s), and NPK residual so the OI-0138 audit can surface them; principle restated — every formula the app computes must live in the registry
**Added:** 2026-05-01 | **Area:** v2-build / calcs / registry / dev-tools | **Priority:** P3 (architectural completion; unblocks OI-0138 Phase 5 from showing fewer calc cards than originally intended; does not block field testing or any user-facing flow)

**Status 2026-12-10:** folded into **OI-0297** (registry made complete and checked by a sync test; the 11 unregistered calcs get ids in P2–P4). Close with OI-0297 P4. Earlier status follows.

**Status:** open — DESIGN REQUIRED, narrow scope. Surfaced 2026-05-01 when Claude Code began Phase 5 of OI-0138 and grep'd the calc registry for the seven MVP names listed in the spec; only four (DMI-2, DMI-3, DMI-8, FOR-1) returned matches. The other three (`days-on-pasture`, cost, NPK residual) live inline in feature code — i.e., they exist as JavaScript expressions in dashboard / event-detail / report code but are not registered formulas via `registerCalc()`.

**Why this is a real problem (not just a naming gap):**

Per Tim's principle, locked 2026-05-01: **all calcs should be part of the registry.** The registry is the canonical place for any formula the app computes; any formula living inline in feature code is invisible to the audit, can't be unit-tested through the registry's example fixtures, can't participate in the eventual `explain()` refactor (OI-0142), and can't be surveyed for OI-0103-class drift between what was passed and what the formula expected. Inline formulas are spec violations in disguise.

OI-0138 Phase 5 is shipping with **registry-driven calc-card iteration** (per the 2026-05-01 architectural update — audit iterates `getAllCalcs()` filtered by an applicability predicate, rather than rendering against a hardcoded list). At ship time the audit will surface a card per registered calc that applies to the audited event. Until OI-0144 lands, three classes of formulas the audit *should* be showing are absent because they're not in the registry.

**What this OI captures (narrow scope — three calcs):**

1. **`days-on-pasture` calc** — proposed name `EVT-1` (pending Tim confirmation; domain prefix per existing convention). Formula: `floor((today − getEventStartDate(eventId)) / 1 day)`. Likely already inlined in dashboard / event-detail / reports. Spec author runs greps to enumerate inline call sites: `grep -rn 'getEventStartDate\|daysOnPasture\|dateInDays' src/features/`. After registration, replace inline call sites with `runCalc('EVT-1', ...)` so the registry is the single source of truth.
2. **Cost calc(s)** — likely several distinct formulas (cost-per-bale, total-event-feed-cost, cost-per-head-day, etc.). Spec author greps inline patterns: `grep -rn 'pricePerKg\|costPerUnit\|feedCost\|inputCost\|totalCost' src/features/` to enumerate. Each distinct formula gets its own `registerCalc({ name: 'CST-N', ... })` entry per the existing CST domain prefix in `feed-forage.js` header. Each registration includes description, formula string, source doc reference, inputs metadata, output metadata, and an example block.
3. **NPK residual calc** — likely lives in a feed/animal feature module. Greps: `grep -rn 'excretion\|nResidual\|pResidual\|kResidual\|npkResidual' src/features/ src/calcs/`. If a domain prefix exists already (NPK?) use it; else agree a name with Tim before registering. Inputs likely include excretion rates from `animal_classes` and head-day counts from `getLiveWindowHeadCount`.

**Acceptance criteria:**

- [ ] All three calc classes registered in `src/calcs/*.js` with full metadata (name, category, description, formula, source, inputs, output, example, fn). New domain files (e.g. `src/calcs/cost.js`, `src/calcs/event-derived.js`, `src/calcs/npk.js`) created if no existing file is the right home.
- [ ] Existing inline call sites migrated to `runCalc(name, inputs)` so the registry is the single source of truth. No parallel inline copies remain.
- [ ] **Grep contracts to lock at OI-0144 design close-out** (specific patterns depend on what the design session enumerates):
  ```bash
  # Days-on-pasture inline expressions outside the registered EVT-1 body:
  grep -rn 'today.*-.*getEventStart\|new Date.*getEventStart' src/features/   # 0 matches
  # Cost-formula inline expressions outside CST-N bodies:
  grep -rn 'qty.*\*.*pricePerKg\|cost.*=.*qty.*\*' src/features/              # 0 matches
  # NPK inline expressions outside NPK-N bodies (refine after greps land):
  grep -rn 'excretionN.*\*.*headCount\|npk.*=.*headCount.*\*' src/features/   # 0 matches
  ```
- [ ] Each new calc has unit tests under `tests/unit/calcs/*.test.js` covering example fixture + edge cases (zero head, missing dates, null inputs, etc.).
- [ ] **OI-0138 audit page automatically surfaces all three new cards** once the calcs land — no audit-code change needed because Phase 5 already iterates `getAllCalcs()`. Verify with a follow-up commit on OI-0138 that asserts the new cards render.
- [ ] V2_CALCULATION_SPEC.md updated: new sections for each registered formula. Formula count in `feed-forage.js` header comment refreshed.

**Coordination with OI-0138:**

- **OI-0144 is independent of OI-0138 Phase 1–7.** OI-0138 ships with whatever is in the registry at that moment (4 cards minimum). OI-0144 lands as a follow-up; the new cards appear automatically because the audit is registry-driven.
- OI-0138 Phase 5 acceptance criteria do **not** block on OI-0144. The "MVP set" language in the spec was tightened on 2026-05-01 to "every registered calc that applies to the audited event," not "exactly seven specific calcs."

**Pre-conditions before opening a design session on this OI:**

- Spec author runs the three greps above (or refined equivalents) to enumerate every inline call site that needs migration. Reports findings in OI-0144 body before locking implementation order.
- Confirm naming convention with Tim: `EVT-N` for event-derived calcs, `CST-N` for cost, `NPK-N` for nutrient excretion (or whichever domain prefix matches existing pattern in V2_CALCULATION_SPEC.md).
- V2_CALCULATION_SPEC.md skim — confirm there are no orphaned spec entries for these formulas already (i.e., spec'd but never registered). If found, link them in OI-0144.

**Companion follow-up (deferred, broader scope — open at OI-0144 close-out):**

A separate OI-0XXX covers a full sweep of the codebase for any *other* inline formulas that should be registered (catch-all completion of Tim's principle). Not in OI-0144's scope; OI-0144 unblocks OI-0138 Phase 5 narrowly. Opens after the OI-0144 grep enumeration to avoid scope creep.

**CP-55/CP-56 impact:** **none** — pure code organization (move inline formulas into the registry). No schema change, no state-shape change, no new tables, no `schema_version` bump.

**Reference points:**

- `src/utils/calc-registry.js` — `registerCalc()`, `runCalc()`, and `getAllCalcs()` definitions.
- `src/calcs/feed-forage.js` (DMI/FOR/CST/FED domains), `src/calcs/feed-state.js`, `src/calcs/capacity.js`, `src/calcs/core.js`, `src/calcs/advanced.js`, `src/calcs/window-helpers.js`, `src/calcs/survey-bale-ring.js` — possible homes for the new calcs (or new files like `src/calcs/cost.js`, `src/calcs/event-derived.js`, `src/calcs/npk.js`).
- `V2_CALCULATION_SPEC.md` — design doc; new calcs need spec entries here too.
- `src/features/dashboard/`, `src/features/events/detail.js`, reports modules — likely homes for the inline formulas to migrate.

**Next step:** Cowork enumerates inline call sites via grep, locks naming convention with Tim, then writes a Claude Code spec file at `github/issues/OI-0144_calc-registry-completion.md`.

---

### OI-0143 — Pre-positioned feed at paddocks with no active event — new `staged_feed_entries` entity (Option 2 framework) so farmers can stage hay before cattle arrive, with hand-off rule converting staged → event-linked when the destination paddock opens an event
**Added:** 2026-05-01 | **Area:** v2-build / feed / schema / ux / data-model | **Priority:** P2 (real-world farmer workflow that the current event-centric model can't represent — Tim has bumped up against this himself; not blocking field testing of the v2 cutover but a meaningful capability gap when farmers pre-position winter hay, drop bales along future rotation paths, or stage feed before cattle arrive in a paddock) | **Status:** open — **DESIGN LOCKED on framework** (Option 2 — new `staged_feed_entries` entity); **DESIGN REQUIRED on workflow details** (entry point, hand-off semantics, partial-consumption rules, multi-event matching). Sub-questions enumerated below for Tim to walk through before a Claude Code spec is written.

**Origin (2026-05-01 design conversation, Tim + Cowork):** While locking OI-0140 Q2, Tim asked the deeper question: *"If delivered where no animals are grazing, how does it get connected to an event once they are grazing in that paddock? Is that possible?"* Cowork laid out three architectural options:

1. Allow `event_feed_entries.event_id` to be nullable + add backfill rule on event open
2. New entity `staged_feed_entries` keyed only on `(batch_id, location_id, date, time, quantity)` — no `event_id`. Hand-off rule converts staged rows → event-linked rows when an event opens at that location
3. "Phantom" location-only event holding pre-positioned hay until a real event arrives, then merging

**Tim's call: Option 2 is the right framework.** Cleanest separation between "feed staged at a place" and "feed delivered to an active event." Schema change required (new table) but the existing `event_feed_entries` table doesn't grow nullable columns and DMI calcs don't need to handle `event_id IS NULL`. The hand-off becomes an explicit, traceable transition rather than an implicit nullable-field interpretation.

**Why this matters in the field:** Tim's specific scenario is winter pre-positioning — drop hay in the pasture in fall before snow makes access difficult, cattle arrive weeks later. Other farmer workflows the current model also can't represent: dropping bales along a future rotation path so the cattle find them as they move; staging feed at remote paddocks during a single trip to amortize transport; feeding a paddock that is being temporarily un-grazed (recovery / observation). All are "feed at a location, not yet attached to a grazing event."

**Framework — Option 2 mechanic (DESIGN LOCKED):**

A new entity `staged_feed_entries` parallel to `event_feed_entries` but with no `event_id`:

```
staged_feed_entries
  id              uuid (pk)
  operation_id    uuid (fk → operations)
  batch_id        uuid (fk → batches)
  location_id     uuid (fk → locations)
  date            date
  time            text (HH:MM, optional)
  quantity        numeric
  notes           text (optional)
  created_at      timestamptz
  updated_at      timestamptz
```

When an event opens (or is already open) at the destination location, a hand-off step converts qualifying staged rows into `event_feed_entries` rows attached to that event.

**Sub-questions to resolve before Claude Code spec is written (DESIGN REQUIRED):**

- **SQ1 — Entry point for staging.** Where in the UI does a farmer stage feed? Three candidates: (a) location detail page → new "Stage feed" action; (b) batches/inventory screen → "Drop at location" action picking a destination; (c) a new "Inventory" tab/route. Cowork's lean: **(a)** — location detail is where the farmer thinks "this paddock"; matches the spatial mental model. (b) is also valid for "I'm planning a feed-out trip from inventory." Both could ship; pick one for v1.
- **SQ2 — Hand-off trigger.** When does a staged row convert to an event-linked row? Three candidates: (i) **automatic on event open** at the same location — every staged row at that location flips immediately when an `event_paddock_window` opens; (ii) **manual via prompt** — when an event opens, app shows a "Stage X bales of {batch} at this paddock — attach to this event?" confirmation; (iii) **on first feed check** — staged rows attach when the farmer takes a feed check on the new event. Cowork's lean: **(i) automatic, with a per-event audit trail** showing which entries were originally staged. Manual prompts add friction; first-check trigger lags reality. Tim's call.
- **SQ3 — Partial consumption between staging and event open.** A bale staged at G-1 might lose to weather, vermin, or be partially eaten by trespass cattle before the planned event opens. The staged row says "1.0 bale on date X"; reality on event-open day is "0.6 bale." Three handlings: (α) hand-off uses staged quantity as-is (`quantity = 1.0`), farmer takes a feed check at event open to record actual remaining; (β) hand-off prompts for current quantity at hand-off time and uses that; (γ) hand-off creates *both* the entry (1.0) and a forced first feed check (0.6) so the math reflects reality. Cowork's lean: **(α)** — keep the staged delivery as a faithful record of what was placed; the next feed check (which OI-0119 already forces on sub-move close, and the OI-0139 prefill consolidates on) captures actual remaining. Lowest friction, highest data fidelity. Tim's call.
- **SQ4 — Multi-event matching.** Two open events both grazing locations under the same paddock window? (Strip grazing across multiple groups, or sequential events that share a sub-paddock briefly.) When a staged row is at location L and two events both have open windows at L, which event does the row attach to? Cowork's lean: **the most-recently-opened `event_paddock_window` at that location** — same recency rule as OI-0140's picker default. Edge case is rare in practice but the rule should be deterministic. Tim's call.
- **SQ5 — Staging visibility on location detail.** A paddock with staged feed but no active event — should the location card render a "X bales staged" chip / row? Cowork's lean: **yes** — make it visible at-a-glance that there's hay sitting at a location even when no cattle are there. Otherwise the staged feed becomes "out of sight, out of mind" and farmers can lose track. Tim's call.
- **SQ6 — Edit / delete staged rows before hand-off.** Can a farmer edit a staged row before any event handles it (correct quantity, change location, delete entirely)? Cowork's lean: **yes — full CRUD on staged rows before hand-off; once handed off to an event, the row is an `event_feed_entries` row and follows that table's edit/delete rules.** Tim's call.

**Schema change:** **YES** — new table. Migration adds `staged_feed_entries` plus FKs to `operations`, `batches`, `locations`. RLS policies parallel to `event_feed_entries` (operation member access). Schema version bump.

**CP-55/CP-56 impact:** **YES** — new table = new entry in `BACKUP_TABLES`, new position in `FK_ORDER` (after `batches` and `locations`, before any consumers; staged rows hand off to `event_feed_entries` so they sit before that in dependency order). New `BACKUP_MIGRATIONS[N]` entry to no-op the version bump for old backups (staged_feed_entries simply doesn't exist in pre-migration backups; restore should default to empty array, not error). Round-trip test required.

**Calc / DMI impact:** Staged rows are NOT consumed by any calc until they hand off to an event. Pre-event staged inventory shows on the location card / inventory screen but doesn't enter `feed-forage.js` or `getLiveRemainingForMove` until it's handed off. Once handed off, the new `event_feed_entries` row participates in the existing cascade unchanged.

**Files (anticipated, will be locked in spec after sub-questions resolve):**

- `supabase/migrations/NNN_staged_feed_entries.sql` — new table + RLS + indexes
- `src/entities/staged-feed-entry.js` — new entity file
- `src/data/store.js` — add entityType + collection accessor; consume in `getVisibleX` patterns where appropriate
- `src/data/sync-registry.js` + `src/data/push-all.js` — register new entity
- `src/data/backup-export.js` `BACKUP_TABLES` — add table
- `src/data/backup-import.js` `FK_ORDER` — add position; bump `CURRENT_SCHEMA_VERSION`
- `src/data/backup-migrations.js` — `BACKUP_MIGRATIONS[N]` no-op
- `src/features/locations/...` (or wherever SQ1 lands) — new "Stage feed" entry point
- `src/features/feed/staging-handoff.js` — new helper for the hand-off rule
- Hooks into `src/features/events/event-start.js` (or wherever paddock windows open) — trigger hand-off per SQ2
- `src/i18n/locales/en.json` — staging-related keys
- New unit tests (entity round-trip, hand-off rule, edge cases) + e2e (Supabase round-trip per CLAUDE.md §"E2E Testing — Verify Supabase, Not Just UI")

**Acceptance criteria (high-level — locked in detail when SQ1–SQ6 resolve):**

- [ ] Migration NNN ships, applied + verified against Supabase per CLAUDE.md §"Migration Execution Rule — Write + Run + Verify"
- [ ] `staged_feed_entries` entity round-trips (toSupabaseShape ↔ fromSupabaseShape) with full FIELDS coverage
- [ ] Numeric coercion on `quantity` per CLAUDE.md §"Known Traps" (PostgREST string-numeric)
- [ ] CRUD on staged rows works (per SQ6 lean)
- [ ] Hand-off rule fires per SQ2; staged rows transition cleanly to `event_feed_entries`; original staged row is deleted (or marked handed-off — sub-decision per SQ2 detail)
- [ ] Multi-event matching deterministic per SQ4
- [ ] Location card shows staged inventory per SQ5
- [ ] CP-55/CP-56 round-trip clean (existing backups → restore → re-export → diff: no drift)
- [ ] Tim's pre-positioning workflow verified end-to-end (stage hay at G-1 today, open an event at G-1 next week, staged row converts to event-linked row, feed check at event-open captures actual remaining)

**Architectural notes:**

- Same drift-class avoidance as OI-0117 / OI-0133 — by separating "staged" from "event-linked" into distinct tables rather than overloading `event_feed_entries.event_id` with nullable semantics, we avoid creating a stored-vs-derived ambiguity. The hand-off is an explicit, atomic, auditable transition.
- The hand-off rule has the same temporal-ordering concerns as OI-0139 (strict-`>` on timestamps). When a staged row dated 2026-04-15 hands off to an event opened 2026-05-01, the resulting `event_feed_entries` row keeps `date = 2026-04-15` (faithful to physical reality). The first feed check on the new event correctly treats this as a pre-check delivery.
- **PLUGIN IMPROVEMENT candidate:** event-centric data models often need a "no-event-yet" staging surface for assets that exist before the event. A pattern of "staged_X paired with event_X tables, with explicit hand-off helpers" might generalize to other domains (staged observations, staged amendments). Worth flagging once OI-0143 ships.

**Spec file:** `github/issues/OI-0143_pre-positioned-feed.md` — DESIGN REQUIRED placeholder. Full implementation spec written after Tim resolves SQ1–SQ6.

**Related:**
- **OI-0140** (open, locked 2026-05-01) — feed delivery picker for active events. Sister OI: OI-0140 fixes routing within an event; OI-0143 adds the "no event yet" surface. Both ship cleanly without dependency.
- **OI-0138** (open, DESIGN REQUIRED) — Dev Mode Event Audit view. Once OI-0143 ships, the Event Audit view should also surface "originally staged" provenance on `event_feed_entries` rows that came in via hand-off.

---

### OI-0142 — Calc registry: introduce per-calc `explain()` for centralized input resolution; graduate audit-code resolvers (OI-0138 MVP) to single source of truth
**Added:** 2026-05-01 | **Area:** v2-build / calcs / architecture / refactor | **Priority:** P3 (architectural cleanup, not user-blocking; deferred until pattern-pressure or scale forces it; recorded so the direction isn't lost when OI-0138 ships)

**Status:** open — DEFERRED, no design session scheduled. Recorded as the eventual end-state for OI-0138's calc-card resolver pattern. Do not build until: (a) OI-0138 ships and we've collected feedback on which calcs the audit surfaces; (b) the audit-code resolver count grows past ~10 and duplication starts hurting; or (c) another use case emerges that benefits from per-calc input-resolution-with-source (e.g., an in-spec "explain this number" affordance on user-facing surfaces, a debug-mode tooltip on dashboard cards, etc.).

**Why this is deferred (not done up front):**

OI-0138's MVP locks Option 1 (sidecar audit-code resolvers in `src/features/dev-mode/audit-resolvers.js`) over this option for one reason: cost. Adding `explain()` to each calc would touch all ~35 registered calcs, move resolver logic from feature code into calc files, change the pure-function invariant the calc layer is built around (calcs would have to import store helpers), double the calc test surface, and introduce drift risk between `fn()` and `explain()`. That's not "Dev Mode work" — it's a calc-architecture refactor that Dev Mode happens to benefit from. Buying it just for Dev Mode is too much code touch for the leverage. See OI-0138's Q6 lock for the full cost breakdown.

**What this OI captures (for the future):**

When the time comes, the refactor looks like:

1. Each `src/calcs/*.js` calc gets a sibling `explain(context)` function that resolves inputs from the store, runs the existing `fn()`, and returns `{ inputs: [{ name, value, source }], output }`.
2. `registerCalc()` accepts a new `explain` field; the registry exposes it via `getCalcByName(name).explain`.
3. The audit-code resolver in `src/features/dev-mode/audit-resolvers.js` becomes a thin dispatcher that calls `calc.explain(context)` instead of doing per-calc work.
4. New round-trip test per calc: `expect(fn(explain(ctx).inputs)).toBe(explain(ctx).output)` — guards against drift between the two paths.
5. Feature code that currently resolves inputs inline (e.g. the dashboard's DMI-2 prep loop) consolidates to call `calc.explain(ctx)` and discard the trace, eliminating duplicate resolution logic. Optional second-pass cleanup.

**Pre-conditions before opening a design session on this OI:**

- OI-0138 MVP shipped and in use for at least one full sprint of field testing.
- ≥10 audit-code resolvers in `src/features/dev-mode/audit-resolvers.js`, OR a second consumer of resolver-with-source has emerged.
- Time available for a 35-file refactor plus its expanded test surface.

**CP-55/CP-56 impact:** **none** — `explain()` is computed-on-read, no schema change, no state shape change.

**Reference points:**

- `src/utils/calc-registry.js` — registry definition; `registerCalc()` would gain an `explain` field.
- `src/calcs/feed-forage.js`, `src/calcs/feed-state.js`, `src/calcs/capacity.js`, `src/calcs/core.js`, `src/calcs/advanced.js`, `src/calcs/window-helpers.js`, `src/calcs/survey-bale-ring.js` — every file gets touched.
- `src/features/dev-mode/audit-resolvers.js` (created by OI-0138) — graduates from sidecar to thin dispatcher.

---

### OI-0129 — Weaning pipeline never wired end-to-end — dashboard nudge reads non-existent `group.weaningTargetDays`, ANI-3 calc has no feature-code consumer, no Reports Weaning tab; **DESIGN REQUIRED**, do not build
**Added:** 2026-04-21 | **Area:** v2-build / weaning / dashboard / reports / DESIGN REQUIRED | **Priority:** P2 (silent dead feature — looks built from a code review, never fires for a user; weaning is a primary management decision Tim wants to surface)
**Checkpoint:** **NOT bundled into the animal-classes-fix-package** — needs design pass first

**Status:** open — DESIGN REQUIRED, do not build

**Problem:** Three broken or missing legs of one user-facing feature:

1. **Dashboard weaning nudge is a dead read.** `renderWeaningNudge` (`src/features/dashboard/index.js:1484–1533`) loops every group and reads `group.weaningTargetDays`. That column does not exist on the `groups` entity (`src/entities/group.js`) and is not in any migration. The lookup always returns `undefined`, the nudge always short-circuits, the user has never seen it. The role filter `['calf', 'lamb', 'kid', 'young'].includes(role)` is correct (offspring roles per the seed-data flip in OI-0127); it's the date math that has nothing to read.
2. **ANI-3 calc is registered with no feature-code consumer.** `src/calcs/core.js:109–126` defines `target_date = birth_date + weaning_age_days` and registers it. No file in `src/features/` invokes it. Pure formula, no UI surface.
3. **No Reports Weaning tab.** v1 surfaced an upcoming-weanings list under Reports. v2 has no equivalent screen.

**Why this is design-required, not a code fix:** OI-0127 moves `weaningAgeDays` from the dam roles (cow/ewe/doe) onto the offspring roles (calf/lamb/kid). After that lands, every calf carries its species' weaning interval via its class. The pipeline question is **which entity owns the "weaning-due" computation, and where does it surface**:

- **Option A (per-animal, derived on read):** Compute `target_date = animal.birth_date + animal.class.weaning_age_days` for each calf. Dashboard nudge filters animals where `target_date - today` falls in a window (e.g., 14 days out → 30 days past due). Pro: matches Tim's stated model (track per animal). Con: dashboard now scans all animals, not just groups — N is ~10× larger but still small.
- **Option B (group-scoped roll-up):** Add `weaning_target_date` (or `weaning_target_days_offset`) to `groups`. Computed by the same per-animal math at group-formation time, stored as a single date on the group. Dashboard reads what it already tries to read (just under a real column name). Pro: O(groups) scan, matches existing nudge architecture. Con: stored-vs-derived drift class — the same pattern that bit OI-0117. Probably wrong call.
- **Option C (a third "weaning event" entity):** Each calving creates a forward-dated weaning task. Surfaces as both dashboard nudge and a Reports tab. Pro: ties weaning into the events model and into todos. Con: net-new table, larger scope.

Plus: how does Reports surface this? A standalone "Weaning" tab listing upcoming + overdue, or an integrated sub-section of an existing Animals report? V1 had a standalone tab — confirm v2 should mirror.

**Files in question:**

- `src/features/dashboard/index.js:1484–1533` — `renderWeaningNudge`, currently inert
- `src/calcs/core.js:109–126` — ANI-3, currently unused
- `src/features/reports/index.js` — no Weaning tab exists
- `src/entities/group.js` — would change shape under Option B (and only Option B)
- `src/features/animals/cull-sheet.js` / similar — if weaning records are entered manually by the user, that flow exists somewhere; locate before designing

**Acceptance criteria for this OI to move out of DESIGN REQUIRED:**

1. Tim picks Option A / B / C (or a hybrid) for the data model
2. Tim picks Reports placement (standalone tab vs integrated)
3. Tim picks dashboard nudge thresholds (how many days out triggers it, when does it stop showing)
4. CP-55/CP-56 impact assessed once the model is chosen (Option A and C add tables/fields; Option B mutates `groups`)
5. Spec file written to `github/issues/` for Claude Code handoff

**Linked OPEN_ITEMS:**

- **OI-0127** (this session — seed-data weaning role flip) — prerequisite. Without the role flip, a calf has `weaning_age_days = null` and any per-animal weaning math returns nothing
- **OI-0057** (this session — full class rate reset) — companion to OI-0127

**Change Log:**

| Date | Session | Change |
|------|---------|--------|
| 2026-04-21 | Animal-class data integrity sweep | Opened. Discovered while tracing how the seed-data weaning role inversion was reaching downstream code: it isn't, because the downstream code is broken. Marked DESIGN REQUIRED — explicitly NOT bundled into the same Claude Code package as OI-0057/0127/0128/0130. |

---

### OI-0124 — Location `.areaHa` field-name drift: BRC auto-fill silently dead on Move All + Event Detail §5 + Edit Paddock Window + Pasture Survey (class-of-bug, 25+ drift sites across app)
**Added:** 2026-04-21 | **Area:** v2-build / observations / data-integrity / class-of-bug | **Priority:** P1 (user-reported BRC dead on Move All — "typing a ring count does not change the forage cover %"; same symptom silently present on 3 other observation surfaces; broader `loc.areaHa` drift affects 20+ other call sites in locations, harvest, field-mode, amendments, calcs)
**Checkpoint:** three-phase fix — Phase 1 (BRC observation-card surfaces) ships standalone; Phase 2 (drift sweep across all other callers) ships next; Phase 3 (legacy fallback cleanup + Known Trap entry) ships after the sweep. Phase 1 spec: `archive/github/issues/GH-32_location-area-field-brc-fix.md`. Phases 2 + 3 will get their own spec files after Phase 1 lands.

**Status:** open — **Phase 1 closed — 2026-04-20, commit fa04656. Phases 2 + 3 pending.** Four BRC surfaces now read `areaHectares ?? areaHa` (move-wizard.js:401, detail.js:528, edit-paddock-window.js:85, surveys/index.js:309); cross-surface unit test `tests/unit/location-area-field-brc.test.js` asserts the bale-ring helper enters its active state on each surface (4 new cases; suite 1165 → 1169). GH-32 closed. Browser smoke on device still pending user verification. Phase 2 (20+ other drift sites across locations/harvest/field-mode/amendments/feed-forage calcs) and Phase 3 (legacy-fallback cleanup + CLAUDE.md Known Trap entry) still open under this OI.

**What Tim hit (2026-04-21):** After OI-0114 NC-1 shipped BRC reactive auto-fill on the Sub-move Open sheet, Tim reported that the same behavior is broken on the Move All wizard — typing a ring count does not flip the `Forage Cover %` input. Investigation confirmed the bug is present on **four of the five** observation-card surfaces, and only Sub-move Open works.

**Root cause — field-name drift:** The `Location` entity's field is `areaHectares` (`src/entities/location.js:10`, `sbColumn: 'area_hectares'`). But many code paths read `loc.areaHa`, which is `undefined` on every Location object. Result: `paddockAcres` resolves to `null` → `isBrcAvailable()` returns `false` → ring-count listener is a no-op.

This exact drift was partially fixed by **OI-0075** (commit `69cc154`, 2026-04-18) for 8 dashboard sites using the fallback pattern `l?.areaHectares ?? l?.areaHa ?? 0`. That commit's message reads: "The dashboard read `loc.areaHa` in eight places, but the location entity stores the column as `areaHectares`." The pattern is correct; the sweep was scoped only to the dashboard.

**Surface matrix — BRC impact (Phase 1 scope):**

| Surface | File:line | Field read | BRC status |
|---|---|---|---|
| Sub-move Open (pre-graze) | `submove.js:74` | `areaHectares` | ✓ works |
| Move All wizard Step 3 (pre-graze) | `move-wizard.js:400-401` | `areaHa` | ✗ dead |
| Event Detail §5 (pre-graze, open windows) | `detail.js:527-528` | `areaHa` | ✗ dead |
| Edit Paddock Window dialog (pre-graze, open + closed per OI-0118) | `edit-paddock-window.js:84-85` | `areaHa` | ✗ dead |
| Pasture Survey card (pre-graze) | `surveys/index.js:308-309` | `areaHa` | ✗ dead |

**Surface matrix — broader drift (Phase 2 scope):** 20+ other `loc.areaHa` reads miscompute silently. Not BRC-related but the same class of bug. Files:
- `src/features/events/detail.js:452` (area display in §4)
- `src/features/field-mode/index.js:183, 490` (field-mode area display + fold-up totals)
- `src/features/locations/index.js:259, 287, 353, 360, 417, 509, 875-876, 1290` (locations list sort, display, DM-avail calc, form defaults, list rows — multiple sites, some write `areaHa` back into local state)
- `src/features/harvest/index.js:201` (harvest area display)
- `src/features/amendments/entry.js:355` (amendment entry reading location area for ledger routing)
- `src/calcs/feed-forage.js:605, 614, 690` (calc reads `loc.areaHa` — docs at line 560 say caller should pre-compute `areaHa = areaHectares ?? areaHa`; audit which callers comply)

Existing fallback-pattern sites (already OI-0075-correct, but will be touched in Phase 3 cleanup):
- `src/features/dashboard/index.js:413, 514, 994, 1281` (8 dashboard sites use `l?.areaHectares ?? l?.areaHa`)
- `src/features/events/dmi-chart-context.js:49-57` (encapsulates fallback; exposes `areaHa: loc.areaHectares ?? loc.areaHa` as a helper; comment: "no caller should read `.areaHa` directly off a location entity")

**Phase 3 cleanup rationale:** v1-migration (`v1-migration.js:190, 353`) writes `area_hectares` (correct); no live code path writes `loc.areaHa` onto a Location object. The `?? loc.areaHa` fallback appears to be purely defensive against hypothetical legacy in-memory state — per OI-0075's commit: "legacy fallback preserved for in-flight local state." Once Phase 2 migrates every reader to the fallback pattern, Phase 3 grep-verifies no writer produces `.areaHa` on a Location, drops the fallback everywhere, renames any residual readers to `.areaHectares`, and adds a CLAUDE.md §Known Traps entry to prevent recurrence.

**Why this is worth doing in three phases rather than one:**
- **Phase 1 is the observable bug** — Tim hit it today, four farmers will hit it tomorrow. Ship the fix immediately.
- **Phase 2 is silent drift** — visible compute errors in locations list, harvest display, amendment routing, calc fallbacks. Needs a broader audit pass with unit + visual smoke across every affected surface.
- **Phase 3 is the class-of-bug defense** — once the drift is swept, the legacy fallback can come out. Shipping the cleanup in the same commit as the sweep would obscure which reads were silently broken versus which were already using the fallback.

**Phase 1 acceptance criteria (spec file has full detail):**
- All 4 surfaces: typing a ring count flips Forage Cover % to a computed value when `farm_settings.bale_ring_residue_diameter_cm` is set
- Helper note under the ring-count input flips from inactive to the active "Ring diameter X ft · paddock Y ac" copy
- Preview chip shows computed cover %
- `npx vitest run` clean; new unit test per surface asserting `paddockAcres` is non-null when the Location has `areaHectares` set
- Manual smoke on all 4 surfaces (browser)

**Phase 1 files affected:**
- `src/features/events/move-wizard.js:400-402` (destLoc area read)
- `src/features/events/detail.js:527-529` (loc area read in openPaddockWindows loop)
- `src/features/events/edit-paddock-window.js:84-86` (loc area read in dialog open)
- `src/features/surveys/index.js:308-310` (initialLoc area read in pre-graze card render)
- `tests/unit/` — one new test per file (or a single `location-area-field-brc.test.js` cross-surface file) asserting the prop is wired

**CP-55/CP-56 impact:** None — this is a read-path correction only. No persisted shape change, no entity field change, no migration.

**Schema change:** None.

**Base doc impact:** None for Phase 1. Phase 3 will add a CLAUDE.md §Known Traps entry: "Location's area field is `areaHectares`, not `areaHa`. Reading `loc.areaHa` directly is a silent-zero bug — the field doesn't exist on Location objects coming out of `fromSupabaseShape`. Either use `loc.areaHectares` directly (preferred post-Phase-3) or `loc?.areaHectares ?? loc?.areaHa` (legacy-safe pattern from OI-0075)."

**Related:**
- **OI-0114** (shipped 2026-04-18) — NC-1 fixed BRC on sub-move Open using the correct field name. This OI extends the fix to the other four surfaces that were left silently broken.
- **OI-0075** (closed 2026-04-18) — established the `?? areaHa` fallback pattern for dashboard. Phase 2 applies the same pattern across the remaining 20+ drift sites; Phase 3 retires the fallback.
- **OI-0112** (umbrella — shipped) — Observation Boxes Redesign. BRC auto-fill is a first-class acceptance criterion of the shared pre-graze card; the card itself renders correctly, callers are passing `null` because of the field-name typo.
- **OI-0118** (shipped 2026-04-20) — Edit Paddock Window observation cards. Introduced `edit-paddock-window.js:84-85` using the wrong field name. Inherited the drift from the other call sites — not an OI-0118 regression, but Phase 1 closes the gap OI-0118 landed on top of.

**Notes:**
- `paddock_observations` column `paddock_acres` does not exist and is not needed — BRC is a live-compute operation at render time, not a persisted field. The issue is purely the `Location` read, not the observation write.
- `amendment-location.js` entity genuinely has an `areaHa` field (`sbColumn: 'area_ha'`) for amendment-level location snapshots. This is a different entity and is not affected by Phase 1/2/3 — the drift is exclusively on the `locations` table reads.

---

### OI-0123 — Sub-move close forced feed-check card labels by feed-delivery location, not the window being closed — confusing when delivery loc ≠ closing loc
**Added:** 2026-04-20 | **Area:** v2-build / events / submove / ui | **Priority:** P2 (OI-0119 forced-feed-check prompt is firing correctly but is not being recognized by the user because the card's visual framing does not match the user's mental model of "closing window X should ask about feed at X")

**Status:** open — DESIGN REQUIRED, do not build

**Context:** Tim closed the G-3 paddock-window sub-move on event `da54838f-...` at 2026-04-20 18:59:21 UTC. The prior event had one feed delivery (batch `bef27752-...` → G-1 on 2026-04-18). OI-0119's forced feed-check card rendered and was submitted — Supabase confirms a feed_check row `b6d1448f-...` created at 18:59:21.584 UTC (11ms after the window close) with `remaining_quantity=0.5` on batch → G-1, alongside check item. The spec behavior worked — Tim's recollection that "it did not ask me" is the symptom, not the bug.

**Root cause (UX, not logic):** `src/features/events/submove.js:193-222` groups forced feed-check cards by `${entry.batchId}|${entry.locationId}` where `locationId` is the **delivery** location (`event_feed_entries.location_id`), not the **closing** location (`paddockWindow.locationId`). Card heading renders as `${batchName} → ${groupLocName}` at line 215 — "${batch} → G-1" when closing G-3, because the feed was delivered to G-1. Tim reads "batch → G-1" as "this is a feed check for G-1, not for the G-3 close I'm doing" — visually the card doesn't feel like part of the close action. Compounding: Tim had done a manual feed check on the same batch → G-1 combo only 6 minutes earlier (at 18:53), so the forced card looked like a duplicate of what he just did.

**Why the spec is technically correct:** Stored feed at the event level lives wherever it was delivered, not at the window being closed. Feed delivered to G-1 is still being consumed by animals on G-1 AND G-3 (same event, same group). Closing the G-3 window doesn't change where the stored feed physically sits. The forced check asks "before you close this window, record remaining stored feed across the event" — which is correct data-model behavior. The problem is the UX framing makes it look like a question about G-3.

**Proposed fixes (pick one or combine):**

Option A — **Re-frame the card heading and surrounding copy** so the card reads as part of the close action, not a standalone feed check:
- Section title: "Record feed remaining before closing {closingLocName}" (already set to `t('feed.feedCheck')` at line 187 — change to an OI-0123 key that mentions the close)
- Card heading: `${batchName} (at ${deliveryLocName})` — moves the delivery location to a parenthetical so the visual weight lands on the batch, not the delivery paddock
- Sub-hint: "Feed is still being consumed from {deliveryLocName} by animals across this event." — explicit rationale

Option B — **Suppress the forced card when a manual feed check on the same batch+location happened very recently** (e.g. within the last 30 minutes on the same day). Reads the most-recent check per batch+location; if `nowMinus30min < check.createdAt`, seed the card's "remaining" input with the recent check's value AND show a "last recorded 6m ago" hint, OR hide the card entirely and mark the close interval as already-anchored. **Warning:** this changes the invariant OI-0119 specced ("sub-move close always strikes a clean actual/estimated boundary"). The boundary would rely on the prior check, which might not have been intended as a close-anchor.

Option C — **Both.** Re-frame (A) always, and additionally suggest the prior check's value as the default (not suppress the card) so the user can confirm with a single tap.

**Default recommendation:** Option A + the "seed with prior check's value" half of C. Don't suppress — the close-boundary invariant matters. But reduce the friction of confirming.

**Files affected (once design locked):**
- `src/features/events/submove.js` — section header copy + card heading layout (lines 184-222)
- `src/i18n/locales/en.json` — new strings for re-framed heading + hint
- If Option C: default-value read from the most-recent feed check item for each batch+location combo at render time
- Unit test coverage: header reads with the closing location name, pre-fill logic if applicable
- E2E test: close a sub-move where delivery location differs from closing location; verify the heading reads as expected

**Acceptance criteria (once designed):**
- [ ] Sub-move close sheet's forced feed-check section clearly reads as part of the close action
- [ ] Card heading does not suggest the check is "for" the delivery location in a way that conflicts with the user's current action (closing a different window)
- [ ] User recognizes the card as an ask and remembers submitting it after the close
- [ ] No regression on the OI-0119 close-boundary invariant — every sub-move close still writes a feed check that anchors the prior interval's storedDmiKg

**Related OIs:**
- OI-0119 (closed 2026-04-20) — specced the forced feed check. This OI is UX-layer refinement on top of the shipped mechanism.
- OI-0122 (below) — same field session; both stem from the cross-event move Tim did at 19:01.

**Notes:**
- This OI is strictly about the sub-move close forced-feed-check card's visual framing. The gate logic (`hasStoredFeed = eventFeedEntries.length > 0`) is correct. No change to when the card fires — only how it reads.
- Tim's hypothesis that "the feed check i did right before is what suppressed the force" is incorrect: the data shows both the manual check (at 18:53) and the forced check (at 18:59) saved successfully. The force fired; it just wasn't recognized. This OI exists because the UX made the force invisible, not because the force failed.

---

### OI-0121 — Dashboard & Event Detail card summary line (DMI-4) disagrees with DMI-8 chart bars on the same card (two calcs, two stories)
**Added:** 2026-04-20 | **Area:** v2-build / calcs / dashboard / event-detail / ui | **Priority:** P1 (live field-testing surface — D location card showed "88% est. pasture / 12% stored" in its summary line while the adjacent 3-day chart rendered Monday entirely red (deficit). The two numbers are produced by different calcs and the user sees them side-by-side as contradictory facts about the same event.)
**Checkpoint:** Phase 3.5 polish (follow-up to OI-0119, ships standalone)

**Status:** open — DESIGN LOCKED: **Option A** (Tim 2026-04-20). Retire DMI-4 on the card; derive summary line (pasture % / stored % / deficit %) from DMI-8 cascade totals over the same window the chart covers. Four sub-questions still need answers before build: (1) aggregation window — 3-day rolling (matches chart) vs full-event vs today only; (2) does DMI-4 stay in the calc registry as an internal component or retire entirely; (3) Event Detail §8 + §15 scope in same commit as Dashboard or phased; (4) deficit rendering in the summary text — "0% pasture / 0% stored / 100% deficit" vs a separate callout like "⚠ Deficit today: 44 lbs DM short". Tim to answer each before spec converts to `github/issues/` file for Claude Code.

**What's wrong:**

On the Dashboard event card (and the Event Detail §8 + §15 summary block), the card currently renders two things that describe the same pasture-vs-stored breakdown:

1. **The summary text line** (e.g. "88% est. pasture · 12% stored · 28 lbs DM ...") — populated at `src/features/dashboard/index.js:1103-1107` from **DMI-4** (`src/calcs/feed-forage.js:97-122`).
2. **The 3-day chart bars** (green pasture / blue stored / red deficit) — populated at `src/features/dashboard/index.js:1339-1361` from **DMI-8** via `computeDmi8Days(event, dmi8)` (`src/features/events/dmi-chart-context.js:115-167`).

These two calcs use fundamentally different models:

- **DMI-4** is a naïve mass-balance over the whole event period: `pasture_dmi = total_dmi_required − stored_consumed`. It credits everything that wasn't eaten from stored feed to pasture, **regardless of whether the pasture pool can actually supply that much.** It has no concept of pool depletion.
- **DMI-8** is the walk-forward cascade shipped under OI-0119. For each day from event start to today, it decrements the FOR-1 pasture pool, then stored, then deficit. It knows when pasture has been grazed out.

For low-yield or long-duration events the two will always disagree, because DMI-4 over-credits pasture once the physical pool is exhausted.

**Observed case (D event, 2026-04-20):**
- Event start: 2026-03-24 (28 days on pasture)
- Group windows: 3 active, 16 head total
- FOR-1 initial pasture pool: ≈ 1,162 kg DM
- 28-day demand: ≈ 16 head × 28 days × ~8 kg/head/day = ≈ 3,584 kg DM
- Stored consumed (net, after close-reading residual): ≈ 430 kg DM (12% of demand)
- DMI-4 result (summary line): pasture = 3,584 − 430 = 3,154 kg = **88%** → reads as a healthy-pasture event
- DMI-8 result (chart): pasture pool of 1,162 kg exhausted around day 15; stored took over through mid-April; stored is now exhausted too → **Monday renders red (deficit)**

Both results are internally correct. The problem is the card tells the user two contradictory stories about the same event in two adjacent glyphs.

**Why it matters:**

- The summary line is the at-a-glance text the farmer reads first. "88% pasture" says "grazing is fine, we have pasture left." The chart directly below says "you're in deficit today." The user must reconcile this themselves — and if they skim only the text, they miss the red bar.
- The OI-0119 cascade was the expensive, correct thing to build. Leaving DMI-4 in place as the headline number undercuts its value.
- This is the same bug class as OI-0117's "two stored columns for one derivable fact = silent drift" — except here it's "two calcs for one derived metric = visible contradiction."

**Two possible fixes (require design decision):**

Option A — **Retire DMI-4 on the card; derive summary from DMI-8 cascade totals.**
Sum the cascade's per-day pasture/stored/deficit outputs over the window the summary describes (likely the rolling 3-day chart window, or the full event window). Produce pasturePct / storedPct / deficitPct from those sums. Summary line and chart bars use the same source of truth.

Option A pros: one calc, internally consistent card. Extends cleanly to a three-value breakdown (pasture / stored / deficit) so the summary can signal deficit in text too.
Option A cons: the DMI-4 number changes for every card (will drop sharply for long events where pasture depleted). Users who've internalized current numbers will see a visual shift. Requires deciding which window the summary aggregates over (see Open design questions below).

Option B — **Keep DMI-4 but rename and re-scope it.**
DMI-4 describes "what has been fed" (a supply-side accounting), not "what the pasture could supply." Rename the summary line to something like "Fed this period: 88% pasture, 12% stored" and add a separate "Today: deficit" flag driven by DMI-8. This preserves DMI-4's value (knowing how much the animals actually consumed vs were fed stored) while acknowledging it doesn't represent pasture health.

Option B pros: less behavior change, DMI-4 remains a useful number for understanding feed budgets. Explicit separation of "what was eaten" vs "what was available."
Option B cons: adds another line of text to an already-dense card. Two numbers on the card still, just with clearer labels. Does not resolve the underlying "which number do I trust when I glance" problem.

**Default recommendation:** Option A, but this is a judgment call Tim should make. DMI-4 was spec'd in V2_CALCULATION_SPEC.md §4.2 as "mass balance approach — assumes full daily intake met. Reasonable approximation" — language that pre-dates DMI-8 and should be re-visited.

**Open design questions (must answer before implementation):**

1. **Aggregation window for Option A:** should the summary reflect the full event (from event start to today), or the chart's rolling 3-day window, or today only? The chart is 3-day; matching that seems most consistent, but farmers may want the "whole event so far" number.
2. **Does DMI-4 stay in the calc registry (Option A) as a component of other calcs, or retire entirely?** If retained, its name/docs need a clearer "not for card display" disclaimer.
3. **Does Option A extend to the Event Detail §8 + §15 surfaces, or only the Dashboard card?** Both currently read DMI-4 from the same path; both would need the same treatment.
4. **Deficit rendering in the summary line:** if Option A is chosen, should a deficit day show as "pasture 0% / stored 0% / deficit 100%" in the text, or a separate callout like "⚠ Deficit today: 44 lbs DM short"?

**Files affected (once Option is chosen):**
- `src/features/dashboard/index.js` — the event-card builder around lines 1099-1108 (summary split) and 1260-1400 (summary + chart composition)
- `src/features/events/detail.js` — §8 Forage and §15 (wherever the event detail surfaces read DMI-4)
- `src/calcs/feed-forage.js` — DMI-4 rename/retire + V2_CALCULATION_SPEC.md §4.2 update
- `V2_CALCULATION_SPEC.md` — section §4.2 (DMI-4) — update docs to reflect retirement or rename
- `V2_UX_FLOWS.md` §17.7 (Dashboard) + §17.15 (Event Detail) — update summary-line wording
- `UI_SPRINT_SPEC.md` — add SP-13 (or similar) capturing the reconciled spec
- Tests: unit coverage for the new card-summary calc (Option A) or the renamed DMI-4 (Option B); visual/e2e coverage that the summary line and chart report the same pasture/stored/deficit picture on a depletion case like D

**Acceptance criteria (once designed):**
- [ ] Card summary line and chart bars are consistent: if chart shows deficit, summary reflects it
- [ ] D event card (and any long-duration/low-yield event) no longer reads "88% pasture" while chart bars are red
- [ ] V2_CALCULATION_SPEC.md §4.2 reflects the chosen disposition of DMI-4
- [ ] Unit tests cover a depletion scenario (pasture pool exhausted mid-period, stored exhausted before today) and assert summary line + chart agree
- [ ] E2E test covers the Dashboard card render for a known-deficit event

**Related OIs:**
- OI-0119 (closed 2026-04-20) — shipped the DMI-8 cascade. This OI is the natural follow-up: now that DMI-8 is the truth, the card summary should reflect it.
- OI-0075 Bug 3 — the prior card-data drift class (capacity line); pattern parallels this one.
- OI-0117 — "two stored columns for one derivable fact = silent drift." Same failure mode in the calc layer.

**Notes:**
- Observation data drift (D's pre-graze observation has `source_id = event_id` instead of `pw.id`, a pre-OI-0112 artifact affecting 50/73 event-sourced observations) is **NOT** the direct cause of this bug. `pickPreGraze` in `feed-forage.js:589-597` has a `(locationId + most-recent createdAt)` fallback that still selects D's observation. The fallback is load-bearing until OI-0113 drops the table; see OI-0113 for the data-quality cleanup. The contradiction described above is purely the two-calc disagreement.
- PLUGIN IMPROVEMENT candidate: when a PWA card surfaces two numbers from two calcs that describe the same underlying phenomenon, add a sanity check that the numbers reconcile within a tolerance, surfaced at commit/test time. Current project-infrastructure plugin has no rule for this. Worth logging once the design here is decided.

---

### OI-0098 — Inline edit/delete of historical weight records in Edit Animal (DESIGN REQUIRED, do not build)
**Added:** 2026-04-18 | **Area:** v2-build / animals / weight / architecture | **Priority:** P3 (quality-of-life improvement; not blocking any current flow)
**Checkpoint:** deferred — design session needed before implementation

**Status:** open — **DESIGN REQUIRED, do not build.** Deferred from OI-0096 because editing or deleting a past weight record ripples into the window-split architecture (OI-0091/0094/0095) in ways that need an explicit answer.

**The problem OI-0098 solves:** Edit Animal currently shows a read-only "Weight history" list (lines 1313–1328). Farmers have no in-app way to correct a mis-typed weight or delete a duplicate record. Today's only option is the edit-group-window dialog (SP-10), which only reaches `avgWeightKg` on a closed window, not individual per-animal records.

**Why this is a design problem, not an implementation one:**

If a farmer edits a past weight record (say, changes `weightKg` from 450 to 460 on a record dated 30 days ago), that record may have triggered a `splitGroupWindow` call on a now-closed `event_group_window`. The stamped `avgWeightKg` on those closed window segments was computed from the original value. Editing the source record creates a question: do the stamped snapshots re-compute, or do they stay frozen?

Same shape for delete. Deleting a past weight record removes one sample from the group's average computation. If that sample contributed to a closed window's stamp, the stamp is now stale.

OI-0091 locked in **"stored snapshot for closed windows, live recompute for open windows."** That rule gives us two choices for weight-history edits:

- **A — snapshots stay frozen.** Edit/delete only affects live values on open windows. Closed windows keep their original stamps. Simple, predictable, but a mistyped weight from two events ago stays wrong in historical reports forever.
- **B — affected closed windows re-stamp.** The helper walks every `event_group_window` that overlaps the record's date, recomputes `avgWeightKg` / `headCount` from current state, rewrites the stamp. More correct, much more complex — and breaks the "closed window = immutable history" invariant we've been leaning on.

Neither choice is obvious. Pick A and it's arguably wrong; pick B and it's a significant architecture amendment.

**Questions to answer before building:**

1. Does edit-a-historical-weight update closed-window stamps (B) or only affect live values (A)?
2. If A, is there a separate "recompute stamps" action (farmer-initiated, explicit) or does mis-entered historical data just live with its original stamp?
3. If B, what's the migration/worker story for windows that have been archived or exported via CP-55? Does the re-stamp propagate to already-exported backups? (Answer: no — backups are frozen, but this means the exported backup becomes an inconsistent view.)
4. Can the farmer delete a record that was the *only* weight sample in a closed window? What happens to the stamp — fall back to `null`? The class default? The prior record?
5. UX: inline pencil/trash icons on each history row, or a separate edit-weight-record sheet? If inline, how does mobile-first UX handle the actions (swipe? long-press?)?
6. Should this bundle with a broader "edit any historical record" affordance (health events, observations, feed checks), or stay narrow to weight only?

**Files likely affected (once design locks):**

- `src/features/animals/index.js` — Edit Animal dialog weight-history section grows edit/delete affordances
- `src/data/store.js` — possibly new helper `reStampClosedWindows(groupId, dateRange)` if design choice is B
- `src/features/health/weight.js` — Edit Weight Record sheet (new) if that UX is chosen over inline
- Existing window-split helpers (`splitGroupWindow` / `closeGroupWindow`) may need retro-rewrite counterparts if B
- E2E coverage: whatever the final UX shape is

**CP-55/CP-56 impact:** potentially yes if design choice is B — any mechanism that rewrites closed-window stamps needs to be reflected in export/import so re-stamped values flow through backups correctly.

**Schema change:** probably none, but can't be ruled out until design locks.

**Related:**

- **OI-0096** — parent OI that deferred this work. OI-0096 replaces the Edit Animal editable `currentWeight` input with a read-only display; historical edit/delete is the follow-up feature.
- **OI-0091** — defines the "stored snapshot for closed windows" rule that makes this a real design question.
- **OI-0065** (reweigh flow — DESIGN REQUIRED) — adjacent unresolved weight-UX work; may inform or share the design answer.

---

### OI-0092 — Residual feed NPK deposits (v1 parity gap)
**Added:** 2026-04-17 | **Area:** v2-build / calcs / feed / fertility | **Priority:** P2 (feature gap — grazing math ignores residual feed as nutrient input to pasture)
**Checkpoint:** post-OI-0091 track — full spec session required before build

**Status:** open — stub only. Flagged during OI-0091 design when Tim asked whether unconsumed/un-transferred feed ends up on the fertility ledger.

**What's wrong:** v1 had a `feed_residual` NPK source alongside `livestock_excretion`. When feed was left on pasture at event close (not consumed, not transferred), v1's `calcResidualOM()` computed the residual organic matter and its N/P/K contribution was deposited to the paddock fertility ledger. v2 dropped this entirely:
- v2 has no residual-feed concept in calcs (V2_CALCULATION_SPEC.md's "residual" refs are all pasture-grass-height, not feed).
- v2's NPK-1 covers only livestock excretion.
- Move wizard close (`src/features/events/move-wizard.js` line 482) hardcodes `remainingQuantity: 0` on close-reading, treating all unconsumed feed as vanished. No NPK deposit fires.
- Net: any event with leftover feed understates NPK deposited on the pasture. Farmer's fertility ledger is incomplete.

**Source references:**
- v1: `GTHO_V1_FEATURE_AUDIT.md` line 479 (`calcResidualOM` formula), line 932 (`feed_residual` NPK source), line 1218 (v1 had `event_feed_residual_checks` table).

**What's needed (short form — full spec required):**
1. **Capture residual at close.** Replace hardcoded zero with a farmer prompt at event close and move close: "Was any feed left on pasture?" Capture remaining qty per batch × location.
2. **Schema addition.** Either `event_feed_entries.residual_qty` (per-entry) or a new `event_feed_residual_deposits` table (per close-event aggregate) — decide during spec. Probably the latter for clean parity with `npk_deposits` shape.
3. **New calc (NPK-R or equivalent).** `n_kg = residual_qty × weight_per_unit_kg × (dm_pct / 100) × batch.n_per_tonne_dm / 1000`. Same for P and K. Port or revise v1's `residualPct` multiplier.
4. **NPK ledger integration.** Deposit rows with source `feed_residual` alongside existing `livestock_excretion` rows. Dashboard + reports pick them up without further wiring (same ledger surface).
5. **UI.** Residual capture step in close flows (event close + move close). Post-close edit path via SP-10 for corrections.
6. **v1 migration transform.** Port `event_feed_residual_checks` rows to the new v2 shape.
7. **CP-55/CP-56 impact.** New column or table → export/import spec update, schema_version bump, backup-migrations chain entry.

**Dependencies:** architecturally independent of OI-0091, but sequencing matters. OI-0091's close flows are the natural insertion point for the residual-capture step. Build OI-0091 first; OI-0092's UI plugs into the existing close path.

**Explicit non-scope of OI-0091:** OI-0091 must **not** modify the `remainingQuantity: 0` behavior. That line stays as-is until OI-0092 lands. OI-0091's spec includes a placeholder comment pointing to OI-0092 so Claude Code doesn't "helpfully" change it.

**Schema change:** yes, shape TBD.

**CP-55/CP-56 impact:** yes — detailed in full spec when written.

**Related:** OI-0091 (close flow integration point), v1 FEED-09 (`calcConsumedDMI` + `calcResidualOM`), v1 NUT-02 (NPK deposits ledger `feed_residual` source).

---

### OI-0079 — Field Mode: Single Pasture Survey Picker Sheet
**Added:** 2026-04-17 | **Area:** v2-build / field-mode | **Priority:** P3
**Status:** open — interim fallback in place (navigates to #/locations)

**Problem:** V1 has a dedicated pasture survey picker sheet for field mode single survey — user selects a location, then the survey form opens for that location. V2 field mode survey-single tile currently navigates to the locations screen as an interim.

**Fix:** Build `openPastureSurveyPickerSheet()` with farm/type filter pills and location cards, similar to the harvest field picker. On selection, open `openSurveySheet(locationId, operationId)`.

---

### OI-0077 — i18n Pass: Hardcoded English Strings Across UI Sprint Screens
**Added:** 2026-04-17 | **Area:** v2-build / i18n | **Priority:** P3
**Checkpoint:** post-UI-sprint
**Status:** open — deferred, batch fix

**Problem:** All UI sprint screens (animals, feed check, feed deliver, dashboard cards, sidebar/header, locations + all 7 connected dialogs) use hardcoded English strings for labels, placeholders, buttons, and messages instead of routing through `t()` from `src/i18n/`. The app is English-only today so this has zero user impact, but it means the i18n infrastructure isn't wired for these screens.

**Scope:** Mechanical fix — no logic or layout changes. For each screen: (1) identify every hardcoded user-facing string, (2) add a key to the locale file, (3) wrap with `t()`. Estimate ~200–300 strings across all sprint screens.

**Fix:** Single dedicated session after the UI sprint is complete. Do all screens in one pass to avoid per-screen overhead.

**No schema impact. No CP-55/CP-56 impact.**

---

### OI-0070 — EST-1: Estimated vs Actual Pasture Accuracy Comparison
**Added:** 2026-04-16 | **Area:** v2-design / calcs | **Priority:** P2
**Checkpoint:** post-UI-sprint
**Status:** open — spec'd, build later. **2026-12-10:** EST-1 parked in V2_CALCULATION_SPEC §4.P (OI-0297 R12) so the catalog sync test compares built calcs only; design kept intact. Needs Tim to schedule.

**Problem:** No way to compare pre-graze estimates (how long the pasture should last) with actual outcomes (how long it did last). This feedback loop is essential for tuning forage type parameters over time.

**Fix:** New calc EST-1 (Event Pasture Accuracy) in the new Accuracy domain. Orchestrates existing calcs: FOR-1 (×2 for pre/post observations), FOR-3 (estimated days), DMI-1 (stored feed), DMI-3 (demand). Two surfaces: (1) summary card on the event detail sheet after event close, headline = "Estimated N days → Actual M days"; (2) accuracy trend report across all closed events. Includes a two-method sanity check (forage measurement vs mass balance). No schema impact.

**Spec:** V2_CALCULATION_SPEC.md §4.12 (added 2026-04-16). Session brief TBD when build is scheduled.

**Not blocking UI sprint.** Build after DMI-8 ships.

---

### OI-0065 — Per-Group Reweigh Moves from Dashboard Card to Animals Area
**Added:** 2026-04-15 | **Area:** v2-design | **Priority:** P3
**Checkpoint:** Follow-up after SP-3
**Status:** open — DESIGN REQUIRED, do not build

**Problem:** V1 shows a per-group reweigh/scale icon next to the Move button on each group row of the dashboard location card. SP-3 removes this icon from the dashboard card and reserves reweigh for the Animals area of the app. The Animals-area entry point for reweigh is not yet spec'd.

**Fix (design required):** Spec the reweigh entry point in the Animals area. Questions to answer:
- Which Animals screen hosts the reweigh action (list, detail, group view)?
- What is the context — single animal, group, all animals on an event?
- How does it integrate with existing weight history (`animal_weights` or equivalent)?
- Does it live on the card-style list row, in the animal detail sheet, or both?

**Why:** Reweigh is an animals-domain action, not a pasture-event action. Keeping it on the dashboard card conflates the two domains and clutters the card. Moving it to Animals aligns with v2's separation of concerns.

**Doc impact:** `V2_UX_FLOWS.md` new section for reweigh flow; `V2_DESIGN_SYSTEM.md` if new patterns emerge.

**Not blocking SP-3** — SP-3 ships without per-group reweigh on the card. Reweigh design can happen in parallel.

---

### OI-0062 — Sheet DOM Pattern: Ensure-on-First-Use for Cross-Route Sheets
**Added:** 2026-04-15 | **Area:** v2-build / architecture | **Priority:** P3
**Checkpoint:** post-3.2
**Status:** open — DESIGN REQUIRED, do not build

**Problem:** Sheet wrappers are created as part of each route's DOM tree (~30 sheets across the codebase). This works when a sheet is opened from its own route, but breaks when a sheet needs to open from a different route (e.g., dashboard calling move-wizard). The wrapper element doesn't exist in the DOM, so the sheet silently fails to open.

**Partial fix applied (2026-04-15):** Three sheets that the dashboard calls (`move-wizard`, `close-event`, `create-survey`) now use the `ensureSheetDOM()` / ensure-on-first-use pattern — matching what `todo-sheet.js` already does. Each `open*` function checks for its wrapper by ID and creates + appends it to `document.body` if missing. The `getElementById` guard prevents duplicates when the route-level wrappers also exist.

**Remaining work (needs Cowork decision):** The other ~27 sheets still use the route-only pattern. This is fine as long as they're only ever opened from their own route. If future features need to call any of them cross-route, they'll need the same `ensureSheetDOM()` treatment. Options:
1. **Reactive** — apply the pattern only when a sheet needs cross-route access (current approach)
2. **Proactive** — migrate all ~30 sheets to ensure-on-first-use and remove the route-level wrappers (cleaner but higher touch count)
3. **App-shell** — create all sheet wrappers once in `main.js` (cleanest, but couples the shell to all features)

**Doc impact:** If Cowork chooses option 2 or 3, update V2_APP_ARCHITECTURE.md §6.2 (Sheet lifecycle) to document the pattern.

---

### OI-0042 — Health Recording: Group Session Mode Not Implemented
**Added:** 2026-04-14 | **Area:** v2-build | **Priority:** P3
**Checkpoint:** post-CP-57
**Status:** open — deferred to Phase 3.5 (Polish). Single-animal mode is functional; group iteration is a workflow convenience.

V2_UX_FLOWS.md §14 specifies group session mode for Weight, BCS, and Treatment recording (iterate through animals in a group). This is not implemented — health recording is single-animal only. No advance-to-next or group iteration pattern in weight.js, bcs.js, or treatment.js.

---

### OI-0036 — Remove v1 Import Option from Settings After Cutover
**Added:** 2026-04-14 | **Area:** v2-build | **Priority:** P4
**Checkpoint:** post-cutover
**Status:** open — deferred until v2 is live and v1 migration is complete

The "Import from v1" option in Settings → Import (CP-57) is a one-time migration tool. After Tim has migrated, verified data, and gone live in v2, the v1 import entry point should be removed from the UI. Not urgent — it does no harm sitting there — but it's cleanup that keeps Settings tidy.

**Fix:** Remove the "Import from v1" button/section from the Settings → Import screen. Delete or gate the migration transform code behind a feature flag or remove entirely. One PR after cutover is confirmed.

---

### OI-0008 — CP-17: Location Picker Recovery Section Always Empty
**Added:** 2026-04-12 | **Updated:** 2026-04-14 | **Area:** v2-build | **Priority:** P3
**Checkpoint:** CP-17
**Status:** open — unblocked, ready to build

**No longer blocked.** OI-0040 fix landed — close observations now capture `recovery_min_days` and `recovery_max_days`. REC-1 calc is implemented in `src/calcs/advanced.js`. All the data and calc pieces exist.

**What remains:** Wire REC-1 into the location picker in `src/features/events/index.js` (line ~644 `renderLocationPicker()`). Currently a comment at line ~664 says "without paddock_observations we can't determine recovery status" and puts all non-in-use land locations into "Ready."

**Fix:**
1. For each non-in-use land location, query its most recent close observation (`type='close'`)
2. If that observation has `recoveryMinDays`, run REC-1 to get `earliestReturn`
3. If today < `earliestReturn` → classify as "Recovering" instead of "Ready"
4. Add a "Recovering" section to the sections array (between Ready and In Use)
5. ~15–20 lines of code. No schema change, no new calc.

---
