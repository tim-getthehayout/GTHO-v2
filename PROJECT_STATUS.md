# GTHO v2 — Project Status

**Last updated:** 2026-12-21, GTHO Build: schema 72 released (Farm Assistant location-to-location bale transfers). Migration `072` applied 1:46:29 PM ET after verified backup `gtho-v2-prod-2026-12-21-pre-072`. `RELEASED_SCHEMA_VERSION = 72`, `HELD_SCHEMA_VERSIONS = []`. OI-0355 Step 4 is live on prod (`sxkmultsfsmfcijvsauf`): `gtho-mcp` v27 (3:11:53 PM ET, `TOOL_VERSION` `'10'`, schema 72) and `gtho-onboarding` v23 (3:12:02 PM ET, schema 72). OI-0359 is built and needs its own `gtho-mcp`-only redeploy (on Tim's go-live card) to move live `gtho-mcp` from `'10'` to `'11'` with guide v2 and `next_step`; no `gtho-onboarding` redeploy is needed. The rest of #441 stays paused. The previous status file (last updated 2026-12-13) is kept verbatim in [archive/PROJECT_STATUS_ARCHIVE_2026-12-21.md](archive/PROJECT_STATUS_ARCHIVE_2026-12-21.md).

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

## 3. Current State (Monday, 2026-12-21)

**Live**

| Item | State |
|------|-------|
| `main` | `4eeb34e3` — live stamp `b2026-12-21.2008-4eeb34e` (PR #772) |
| Connector | OI-0355 Step 4 is live on prod (`sxkmultsfsmfcijvsauf`): `gtho-mcp` v27 (3:11:53 PM ET, `TOOL_VERSION` `'10'`, schema 72) and `gtho-onboarding` v23 (3:12:02 PM ET, schema 72). Code is `TOOL_VERSION` 11 (OI-0359). OI-0359 needs its own `gtho-mcp`-only redeploy (on Tim's go-live card) to move live `gtho-mcp` from `'10'` to `'11'` with guide v2 and `next_step`; no `gtho-onboarding` redeploy is needed |
| OI-0359 | Built, awaiting `gtho-mcp` redeploy. Connector `TOOL_VERSION` 11 after that redeploy. Guided setup wording is unchanged, so `gtho-onboarding` is not redeployed for this fix. The rest of #441 stays paused |
| Schema | prod stamp 72; `RELEASED_SCHEMA_VERSION = 72`; `HELD_SCHEMA_VERSIONS = []` (migration `072` applied 1:46:29 PM ET, ledger `20261221184629`, after verified backup `gtho-v2-prod-2026-12-21-pre-072`) |
| Guided setup | `gtho-onboarding` v22 live on prod, 8:22 AM ET (Tim card t2561s10085): a new setup lasts 60 days |
| Open PRs | none; build queue clear |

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

Older decisions: [archive/PROJECT_STATUS_ARCHIVE_2026-12-21.md](archive/PROJECT_STATUS_ARCHIVE_2026-12-21.md) §4.

## 5. Open Questions / Next Steps

**Active**

1. **Branded assistant link** `https://mcp.getthehayout.com` (OI-0354 §5.3 follow-up, tracked in `OPEN_ITEMS.md`): TLS/ingress in progress with Homelab Build. Once TLS serves, set `GTHO_CONNECTOR_RESOURCE_URL=https://mcp.getthehayout.com` on `gtho-mcp` (redeploy only if the setting needs it), then check the connection-details document and that an existing Supabase-address connection still works. Tim go-live card. Until then the copied link stays the working Supabase address.
2. **Tim's review of open items.** Tim unpaused only the MCP bale transfer (OI-0355, `t2578u`, 12:11 PM ET). The rest stays paused pending that backlog review, including OI-0356, OI-0357, OI-0358 and follow-ups F1–F3. The open list is `OPEN_ITEMS.md`.
3. **OI-0355 — Farm Assistant moves of stored feed between places (released, Step 4 live).** Migration `072` applied 1:46:29 PM ET (ledger `20261221184629 connector_batch_transfer`, `operations.schema_version = 72` on all 3 operations) after verified backup `gtho-v2-prod-2026-12-21-pre-072` (PGlite restore 104/104 tables, 18,288 rows, 0 mismatches; Tim card t2580s10155). Schema 72 is released (`RELEASED_SCHEMA_VERSION = 72`, `HELD_SCHEMA_VERSIONS = []`). Step 4 is live on prod (`sxkmultsfsmfcijvsauf`): `gtho-mcp` v27 (3:11:53 PM ET, `TOOL_VERSION` `'10'`, schema 72) and `gtho-onboarding` v23 (3:12:02 PM ET, schema 72). OI-0359 needs its own `gtho-mcp`-only redeploy (on Tim's go-live card) to move live `gtho-mcp` from `'10'` to `'11'` with guide v2 and `next_step`; no `gtho-onboarding` redeploy is needed. Brief: `session_briefs/OI-0355_MCP_BALE_TRANSFER_2026-12-21.md`.
4. **OI-0359 — Farm Assistant must show a preview and wait for a fresh yes before commit (built, awaiting redeploy).** Connector `TOOL_VERSION` 11 after the `gtho-mcp` redeploy (Tim go-live card). Guided setup wording is unchanged, so `gtho-onboarding` is not redeployed for this fix. The rest of #441 stays paused. Brief: `session_briefs/OI-0359_MCP_PREVIEW_BEFORE_COMMIT_2026-12-21.md`.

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
