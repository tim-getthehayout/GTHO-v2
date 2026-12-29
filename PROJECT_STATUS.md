# GTHO v2 — Project Status

**Last updated:** 2026-12-29, GTHO Build: The sync status redraws after an automatic refresh finishes, when uploads start or finish, and about once a minute while the page is open. It says Stale · refresh now when the last refresh was more than 15 minutes ago, and it shows the fresh time after a refresh. A hidden page does not keep checking. Each status keeps its own icon and words. Client-only. No migration. Schema stays 79 (`RELEASED_SCHEMA_VERSION = 79`, `HELD_SCHEMA_VERSIONS = []`). Brief `session_briefs/SYNC_STALE_AND_WHATS_NEW_2026-12-29.md`. 2026-12-28, GTHO Build: Animals has an Include rechecks checkbox next to Pregnancy Check, Open, and Confirmed bred. It adds confirmed-bred females who have not given birth, labelled Re-check, and is not saved. Print preg-check worksheet on Animals prints exactly the filtered list and shows that filter summary. The worksheet opened from Reports keeps its own pills and does not add rechecks. Client-only. No migration. Schema stays 79 (`RELEASED_SCHEMA_VERSION = 79`, `HELD_SCHEMA_VERSIONS = []`). Brief `session_briefs/PREG_CHECK_RECHECKS_2026-12-28.md`. 2026-12-28, GTHO Build: An open tab checks for an app update every 5 minutes while it stays visible, and also when the window gains focus or the device comes back online. Later still hides the banner until the tab is shown again or the page loads again. Client-only. No migration. Schema stays 79 (`RELEASED_SCHEMA_VERSION = 79`, `HELD_SCHEMA_VERSIONS = []`). Brief `session_briefs/UPDATE_PROMPT_DETECTION_FIX_2026-12-28.md`. 2026-12-28, GTHO Build: The map's date range now ends on today's date at the start of each new session and on login. A To picked in this session is kept for that session, including reloads. From stays remembered per device. Client-only. No migration. Schema stays 79 (`RELEASED_SCHEMA_VERSION = 79`, `HELD_SCHEMA_VERSIONS = []`). Brief `session_briefs/NUTRIENT_FLOW_RANGE_DEFAULT_2026-12-28.md`. 2026-12-28, GTHO Build: Printed preg-check worksheets and certifier audit packets now continue onto more pages, the column header repeats on each page, and the preg-check bottom margin is pinned at 0.5in. Client-only. No migration. Schema stays 79 (`RELEASED_SCHEMA_VERSION = 79`, `HELD_SCHEMA_VERSIONS = []`). Brief `session_briefs/PRINT_WORKSHEET_PAGINATION_FIX_2026-12-28.md`. 2026-12-28, GTHO Build: Event Detail Feed Checks, when collapsed, shows the latest 3 rows. A check with several lines can split at that fold, and Show all still counts checks. Feed Entries is unchanged. Client-only. Schema stays 79 (`RELEASED_SCHEMA_VERSION = 79`, `HELD_SCHEMA_VERSIONS = []`). Brief `session_briefs/EVENT_FEED_COLLAPSE_FIX_2026-12-28.md`. 2026-12-28, GTHO Build: Event Detail Feed Entries and Feed Checks list newest first and show the latest 3 until Show all. Client-only. Schema stays 79 (`RELEASED_SCHEMA_VERSION = 79`, `HELD_SCHEMA_VERSIONS = []`). Brief `session_briefs/EVENT_FEED_HISTORY_NEWEST_FIRST_2026-12-28.md`. 2026-12-27, GTHO Build: prod apply of migration 079 (ledger `20261227182726 weight_refresh_runs`). Backup `gtho-v2-prod-2026-12-27-pre-079`. Ledger has 69 rows. All 3 operations are at `schema_version = 79`. This release PR releases schema 79 (`RELEASED_SCHEMA_VERSION = 79`, `HELD_SCHEMA_VERSIONS = []`, `TARGET_SCHEMA_VERSION = 79`). Refresh past weights on Animals turns on for owners and admins, with Undo from any device. The old Settings → Tools row is removed. Three polish fixes: the preview table reloads after Undo, stay and stays agree with the count, and the desktop Update weights sticky header no longer shows a clipped row line. `gtho-mcp` and `gtho-onboarding` are redeployed by GTHO Design after this PR merges (not deployed by this PR). 2026-12-27, GTHO Build: held migration 079 (`weight_refresh_runs`) is file only and not applied. Prod schema stays 78. `RELEASED_SCHEMA_VERSION` stays 78, `HELD_SCHEMA_VERSIONS` is [79], `TARGET_SCHEMA_VERSION` stays 78. Update weights has Cancel at the top. Refresh past weights on Animals stays hidden until schema 79 is released. Settings → Tools still shows Refresh past event weights while 79 is held. Brief `session_briefs/ANIMALS_BATCH_CANCEL_AND_FILTERED_PAST_WEIGHT_REFRESH_2026-12-27.md`. 2026-12-27, GTHO Build: prod apply of migrations 077 (ledger `20261227071034 certification_seasons_supplements_attachments`) and 078 (ledger `20261227071041 farm_settings_unweaned_adg`). Backup `gtho-v2-prod-2026-12-27-pre-077-078` verified, 0 PGlite mismatches. Ledger has 68 rows. All 3 operations are at `schema_version = 78`. This release PR releases schema 78 (`RELEASED_SCHEMA_VERSION = 78`, `HELD_SCHEMA_VERSIONS = []`, `TARGET_SCHEMA_VERSION = 78`). `gtho-mcp` and `gtho-onboarding` are redeployed by GTHO Design after this PR merges. 2026-12-24, GTHO Design: `gtho-mcp` v32 redeploy after PR #790. Live `gtho-mcp` is **v32** (`verify_jwt: false`, `TOOL_VERSION` `'16'`, 16 named reads, 83 calcs / 0 planned, schema 74), deployed from `be4d3846` (PR #790 boot-error hotfix) at 4:23:11 AM ET Dec 24, 2026 (Tim card t2650s10463, approved 4:21 AM ET), and boots healthy. Earlier that morning `gtho-mcp` v31, deployed from `ca9b9ba1` at 3:07:38 AM ET (Tim card t2647s10444), failed to boot (HTTP 503 `BOOT_ERROR`, `herd-intake.js` imported `checkFeedPlausibility`, which is not exported) and stayed down until v32 replaced it. `gtho-onboarding` is unchanged at v25 (from `e66c6017`, bundles `TOOL_VERSION` `'12'`). Rollback target: v30 source `e66c6017`. Forgejo `main` is `be4d3846` (PR #790), live app stamp `b2026-12-24.0839-be4d384` (Pages run `51545483200`, 3:39 AM ET). Earlier the same file: 2026-12-23, GTHO Build: Mobile polish (phone map scroll above bottom nav, 16px mobile input floor, single-line header/view-strip badges, Move Step 3 date/time fit, Deliver Feed batch spacing, Calendar Pick date; client only, built on `fix/mobile-polish-map-inputs-header` off `main` `53994ce5`, pending merge). OI-0363 Option A (PR #783, `53994ce5`, branch `fix/oi-0363-no-pasture-badge-hint`, Design PASS `#4843`) is live at `b2026-12-23.2059-53994ce` (Forgejo FF-merge Dec 23, 2026, 3:51:12 PM ET; Pages run `51435298847` succeeded 3:59:42 PM ET; zero migrations, zero schema bump, zero edge redeploys). #643 Option A (PR #782, `bd208097`, branch `fix/643-block-animal-delete`) is live at `b2026-12-23.1951-bd20809`. OI-0362 (PR #781, `7dc31bf3`, branch `feat/oi-0362-mobile-member-mgmt-r1`) is live at `b2026-12-23.1833-7dc31bf` (Forgejo FF-merge Dec 23, 2026, 1:24:29 PM ET; Pages run `51406187947` succeeded 1:33:22 PM ET; zero migrations, zero schema bump, zero edge redeploys; `gtho-mcp` v30 + `gtho-onboarding` v25 live from `e66c6017`). Also in this tree: GTHO Build: PR 4a (OI-0327 zone-safe date tests and OI-0228 farmer-facing names) merged as PR #780 (`a516eb04`, branch `fix/oi-0327-0228-tz-tests-ui-ids-r1`) and live at `b2026-12-23.1732-a516eb0` (Forgejo FF-merge Dec 23, 2026, 12:21:16 PM ET; Pages run `51393161317` succeeded 12:33:08 PM ET; zero migrations, zero schema bump, zero edge redeploys); docs: `session_briefs/ITEM4_CLEANUP_HARDENING_2026-12-23.md` (rev 3, sha256 `42709907ce70877b6e809abec0010df54758fdb2caae3fb67ea405a647ec1003`). OI-0318 plain labels on the guided-setup mapping card and draft table (client only) are live at `b2026-12-23.1658-2814ef6` (PR #779, `2814ef6d200692de9b3b2bc2d425c7b8fe9dd6ec`, FF-merged 11:48:35 AM ET; Pages run `51386270821` succeeded 11:58:14 AM ET). OI-0319 and OI-0320 closed as superseded by D3-M1 (068 released Dec 14, 2026); no SQL. Also in this tree: GTHO Build: release schema 74 (invite landing RPC, #630 Option B). Migration `074` applied on v2 prod 10:37:01 AM ET (ledger #64 `20261223153701 invite_landing_rpc`, all 3 operations at stamp 74; Tim card t2601s10255, approved 10:33 AM ET; backup `gtho-v2-prod-2026-12-23-pre-074` verified first, parity 104 tables / 18,404 rows / 0 diffs). The schema 74 release (PR #778, `e66c6017`, live `b2026-12-23.1631-e66c601`) set `RELEASED_SCHEMA_VERSION = 74`, `HELD_SCHEMA_VERSIONS = []`. Forgejo `main` is `53994ce5` (PR #783), live app stamp `b2026-12-23.2059-53994ce`. The schema-74 dual redeploy is done: live `gtho-mcp` is v30 (`TOOL_VERSION` `'12'`) and `gtho-onboarding` is v25, deployed from `e66c6017` at 11:34:14–16 AM ET (Tim card t2601s10255). Code `TOOL_VERSION` stays `'12'`. Farm Assistant template stays `0.1.3`. Now that schema 74 is live, an invite link shows the farm name and prefills the invited email. The rest of #441 stays paused. The previous status file (last updated 2026-12-13) is kept verbatim in [archive/PROJECT_STATUS_ARCHIVE_2026-12-21.md](archive/PROJECT_STATUS_ARCHIVE_2026-12-21.md).

**Purpose:** Single living source of truth for this project. Read at the start of every new conversation or Build session. Update after every significant decision or change. Detail stays in the specs and in `OPEN_ITEMS.md`; this file is the current picture, not a second backlog.

---

## 1. Project Goals

- Pasture and grazing PWA for the farm: locations, animals, moves, harvest, amendments, todos.
- Offline-first, then sync to Supabase.
- Location-aware work: pastures are polygons; a to-do is a pasture or a map point.

## 2. Constraints & Priorities

- Schema first. No UI field without a Supabase column.
- A migration file is not applied until it has been run and verified.
- Writes go through the store and sync queue.
- Forgejo `main` is canonical. Homelab Git Bridge publishes a one-way update to GitHub so Pages can deploy. Do not force-push.
- GPS is foreground only. Shapefile import is out of v1.

## 3. Current State (Wednesday, 2026-12-23)

**Live**

| Item | State |
|------|-------|
| `main` | `d242dff5` (youngstock OI-0356–OI-0358, PR #777) — live stamp `b2026-12-23.1541-d242dff` (PR #777) |
| Connector | OI-0355 Step 4 (place-to-place moves) is live on prod (`sxkmultsfsmfcijvsauf`). PR #774 (F1–F3) is on `main` at `72701560`. Code `TOOL_VERSION` stays `'12'` and the Farm Assistant template stays `0.1.3`. Live `gtho-mcp` is v29 (`TOOL_VERSION` `'12'`, guide v2) and `gtho-onboarding` is v24 after the schema-73 dual redeploy (Tim card t2599s10239). Both are redeployed together again after this schema-74 release is live (Tim card t2601s10255) |
| OI-0359 | Live on `gtho-mcp` v29 (`TOOL_VERSION` `'12'`, guide v2). Guided setup wording is unchanged. `gtho-onboarding` is v24. The rest of #441 stays paused |
| Schema | prod stamp 74 (migration `074` applied 10:37:01 AM ET Dec 23, ledger #64 `20261223153701 invite_landing_rpc`, all 3 operations at stamp 74; backup `gtho-v2-prod-2026-12-23-pre-074` parity 104 tables / 18,404 rows / 0 diffs). This tree `RELEASED_SCHEMA_VERSION = 74`, `HELD_SCHEMA_VERSIONS = []`. Awaiting this release PR merge, then the dual redeploy of `gtho-mcp` and `gtho-onboarding` (Tim card t2601s10255) |
| Guided setup | `gtho-onboarding` v24 live on prod. A new setup lasts 60 days |
| Open PRs | PR #776 (schema 73 release) merged as `a1188eb2`; PR #777 (OI-0356–OI-0358) merged on `main` as `d242dff5`. This change is the schema 74 release, on `d242dff5` |

**Shipped and live, Dec 18–20 bundles**

| Bundle | Item | PR | Live stamp |
|--------|------|----|------------|
| 1 | OI-0349 Net Nutrient Flow rename, hatching, legend | #762 | `b2026-12-20.2129-e0bffab` |
| 2 | OI-0350 Feed & event workflow (residual on feed check, check-before-delivery order, Deliver Feed in Edit event) | #763 | `b2026-12-20.2338-36e730a` |
| 2 (follow-up) | OI-0351 Net Nutrient Flow straight green/red fills | #764 | `b2026-12-21.0030-b7ad723` |
| 3 | OI-0352 What's new release notes, no redundant Update now banner | #765 | `b2026-12-21.0153-16a22b6` |
| 4 | OI-0353 Herd / field workflow (assign newborn to dam, printable preg-check worksheet) | #766 | `b2026-12-21.0329-6f8292f` |
| 5A | OI-0354 Copy assistant link, Farm Assistant guide, branded-link code side | #767 | `b2026-12-21.0427-f57e82e` |
| 5B | OI-0354 held 60-day guided-setup window + migration `071` (file only) | #768 | `b2026-12-21.0525-b031710` |
| 5B | OI-0354 release schema 71 after migration `071` applied 7:07:29 AM ET (ledger 20261221120729) with verified backup `gtho-v2-prod-2026-12-21-pre-071` | #769 | `b2026-12-21.1318-3a79263` |

**Prod hygiene (2026-12-21, 9:40 AM ET):** the orphaned Dec 17 Test Farm guided-setup bot login `dbd9171f` was deleted (RUNBOOK §2, Tim approval 9:37 AM ET), and `auth_revoked_at` was stamped on its revoked connection `1a4c9e71`. No human Test Farm login or farm data was touched; the RUNBOOK §2 orphan query returns 0.

**Docs (2026-12-21, Step 3):** closed and historical material moved to `archive/` (see §5). `OPEN_ITEMS.md` now lists only open, queued, in-progress, parked or deferred items.

## 4. Key Decisions still in force

| Date | Decision |
|------|----------|
| 2026-12-02 | Code PRs merge on Design's PASS, no Tim card (docs-block rule still applies). Docs-only lands have Tim's blanket yes. Migration applies (with verified backup), prod data writes and go-live steps still need Tim's card. |
| 2026-12-04 | The one-PR-at-a-time limit is lifted for independent work; merges still go one at a time. |
| 2026-12-13 | Tests run on Orchestrator's box; docs land in one combined tip after the related code merge, or in the code PR itself. |
| 2026-12-20 | Step 1 workflow rules: one Design pass per PR; block only on a real user-facing bug, failed gate or wrong shipped doc; bundle doc updates into the code PR; settle open questions before a brief is ready for build. |
| 2026-12-21 | After the Step 3 cleanup and the `mcp.getthehayout.com` TLS/ingress work, no new build items are queued until Tim reviews what is still open (`t2569u`). |
| 2026-12-21 | Tim unpaused only the MCP bale transfer (`t2578u`, 12:11 PM ET). The rest of the new build items stay paused for backlog review. |
| 2026-12-23 | Tim `t2592u`: do the youngstock bundle and the listed follow-ups except OI-0221. OI-0355 F1–F3 merged as PR #774. OI-0356–OI-0358 merged as PR #777 (`d242dff5`). #630 Option B merged first as PR #775 (Tim `t2598u`). Option A (`t2594s10206`): Assign newborn to dam stays on until turned off.
| 2026-12-23 | Tim card t2601s10255 (approved 10:33 AM ET): migration `074` applied on prod (ledger #64 `20261223153701`, 10:37:01 AM ET). This PR releases schema 74 (`RELEASED_SCHEMA_VERSION = 74`, `HELD_SCHEMA_VERSIONS = []`). Redeploy `gtho-mcp` and `gtho-onboarding` together after this PR merges and is live. |
| 2026-12-23 | Tim card t2599s10239 (approved 8:55 AM ET): migration `073` applied on prod (ledger `20261223135728`, 8:57:28 AM ET). This PR releases schema 73 (`RELEASED_SCHEMA_VERSION = 73`, `HELD_SCHEMA_VERSIONS = [74]`; 74 stays held for #630). Both were redeployed together after PR #776 went live: `gtho-mcp` v29 (`TOOL_VERSION` `'12'`), `gtho-onboarding` v24. |

Older decisions: [archive/PROJECT_STATUS_ARCHIVE_2026-12-21.md](archive/PROJECT_STATUS_ARCHIVE_2026-12-21.md) §4.

## 5. Open Questions / Next Steps

**Active**

1. **Branded assistant link** `https://mcp.getthehayout.com` (OI-0354 §5.3 follow-up, tracked in `OPEN_ITEMS.md`): TLS/ingress in progress with Homelab Build. Once TLS serves, set `GTHO_CONNECTOR_RESOURCE_URL=https://mcp.getthehayout.com` on `gtho-mcp` (redeploy only if the setting needs it), then check the connection-details document and that an existing Supabase-address connection still works. Tim go-live card. Until then the copied link stays the working Supabase address.
2. **Youngstock bundle (OI-0356–OI-0358).** Merged as PR #777 (`d242dff5`) and live at `b2026-12-23.1541-d242dff`. #630 Option B merged first as PR #775 (Tim `t2598u`). Option A (`t2594s10206`): Assign newborn to dam stays on until turned off in Settings. Brief `session_briefs/OI-0356_0358_YOUNGSTOCK_BIRTH_FIELD_MODE_2026-12-23.md`. Tim `t2592u` also asked for the listed follow-ups except OI-0221. OI-0355 F1–F3 merged as PR #774. The open list is `OPEN_ITEMS.md`.
3. **OI-0355 — Farm Assistant moves of stored feed between places (released, Step 4 live) and F1–F3 (schema 73 released, dual redeploy done).** Migration `072` applied 1:46:29 PM ET (ledger `20261221184629 connector_batch_transfer`, `operations.schema_version = 72` on all 3 operations) after verified backup `gtho-v2-prod-2026-12-21-pre-072` (PGlite restore 104/104 tables, 18,288 rows, 0 mismatches; Tim card t2580s10155). Migration `073` applied 8:57:28 AM ET Dec 23 (ledger `20261223135728 connector_batch_atomics`, all 3 operations at stamp 73; Tim card t2599s10239, approved 8:55 AM ET; backup `gtho-v2-prod-2026-12-23-pre-073` parity 104 tables / 18,404 rows / 0 diffs). Schema 73 was released by PR #776; this PR releases schema 74 (`RELEASED_SCHEMA_VERSION = 74`, `HELD_SCHEMA_VERSIONS = []`). Place-to-place moves are live. F1–F3 are live on `gtho-mcp` v29 (`TOOL_VERSION` `'12'`, template `0.1.3`) after the schema-73 dual redeploy with `gtho-onboarding` v24 (Tim card t2599s10239). Briefs: `session_briefs/OI-0355_MCP_BALE_TRANSFER_2026-12-21.md` and `session_briefs/OI-0355_F1_F3_MCP_BATCH_ATOMICS_2026-12-23.md`.
4. **OI-0359 — Farm Assistant must show a preview and wait for a fresh yes before commit (live).** Live on `gtho-mcp` v29 (`TOOL_VERSION` `'12'`, guide v2). Guided setup wording is unchanged. `gtho-onboarding` is v24. The rest of #441 stays paused. Brief: `session_briefs/OI-0359_MCP_PREVIEW_BEFORE_COMMIT_2026-12-21.md`.
5. **#630 — First-time invited signup landing (074 applied, released by this PR).** An invite link opens Create your account. Shareable `#invite={uuid}` links stay (Tim t2595s10209). No emailed invites. Migration `074` applied on prod 10:37:01 AM ET (ledger #64 `20261223153701 invite_landing_rpc`; Tim card t2601s10255). This release PR sets `RELEASED_SCHEMA_VERSION = 74` and `HELD_SCHEMA_VERSIONS = []`. The farm name and invited-email prefill turn on once this release is live. `gtho-mcp` and `gtho-onboarding` are redeployed together after that (Tim card t2601s10255). Brief: `session_briefs/ISSUE_630_INVITE_LANDING_OPTION_B_2026-12-23.md`.

**Waiting on Tim (from `OPEN_ITEMS.md`)**

- OI-0221 stored forage budgeting: proposed, awaiting approval.
- OI-0234 confirmed-bred May 1 backfill: spec locked; prod data write needs Tim's yes and a verified backup.
- OI-0316 colour tokens: Tim picks the colours.
- OI-0223 standard feed-unit labels: needs Tim's say-so.

**Step 4 (after 2026-12-26):** final prune of `AGENTS.md` / `TEAM.md`, including their `github/issues/` and `session_briefs/` path notes, which now point at archived locations for completed work.

**Archive (2026-12-21)**

- [archive/OPEN_ITEMS_ARCHIVE_2026-12-21.md](archive/OPEN_ITEMS_ARCHIVE_2026-12-21.md) — closed, shipped and historical open items, the old Closed section and Change Log.
- [archive/PROJECT_CHANGELOG_ARCHIVE_2026-12-21.md](archive/PROJECT_CHANGELOG_ARCHIVE_2026-12-21.md) — changelog rows before December 2026.
- [archive/PROJECT_STATUS_ARCHIVE_2026-12-21.md](archive/PROJECT_STATUS_ARCHIVE_2026-12-21.md) — the previous `PROJECT_STATUS.md`.
- `archive/session_briefs/` — completed session briefs. `archive/github/issues/` — historical issue specs.
- `archive/SCHEMA_DUMP_2026-04-17.md`, `archive/UI_SPRINT_SPEC_RETIRED_2026-05-04.md`, `archive/RECONCILIATION_PLAN_RETIRED_2026-05-04.md` — retired root specs.

---

*Update this file after every significant decision so future sessions start with accurate context.*
