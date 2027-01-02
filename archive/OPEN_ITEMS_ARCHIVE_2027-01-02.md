# OPEN_ITEMS archive — 2027-01-02

Items closed, shipped, resolved or superseded before January 2027, moved out of [OPEN_ITEMS.md](../OPEN_ITEMS.md) on 2027-01-02 (monthly docs rotation, GTHO Design). Every line below is copied verbatim from OPEN_ITEMS.md at main 1c0c27c4; nothing was rewritten or dropped. Sections keep their original order. Line numbers in the notes refer to the original file.

Earlier closed and historical entries are in [OPEN_ITEMS_ARCHIVE_2026-12-21.md](OPEN_ITEMS_ARCHIVE_2026-12-21.md).

Note: markdown links inside the copied text were written relative to the repository root. From this folder, read a link such as session_briefs/X.md as ../session_briefs/X.md or ../archive/session_briefs/X.md.

## Archived summary-table rows (original lines 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 86, 93, 98, 99, 100, 103, 104, 106, 107, 108, 109, 110)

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
| OI-0228 | Internal ids shown in UI strings (window-closed toast, event and animal lists, feed transfer rows). #384 can close. | **DONE — LIVE at `b2026-12-23.1732-a516eb0` (PR #780, `a516eb04`, branch `fix/oi-0327-0228-tz-tests-ui-ids-r1`), merged Dec 23, 2026, 12:21 PM ET.** The UI names the paddock, group, or animal. Fallbacks are "another event", "another paddock", "Group", and "Unnamed". `retro-place.js` is gone. The Animals screen (`src/features/animals/index.js`) labels now follow the same rule. Field Mode is out of scope. |
| OI-0299 | Hay harvested per field (new calc + assistant read) | **MERGED (PR #789, `ca9b9ba1`) — live on `gtho-mcp` v32** (deployed from `be4d3846`, PR #790 hotfix, 4:23:11 AM ET Dec 24, 2026; v31 from `ca9b9ba1` failed to boot with HTTP 503 `BOOT_ERROR`). Locked brief `session_briefs/OI-0299_HAY_HARVESTED_LOCKED_2026-12-23.md` (PR #789 F5). Earlier status: BUILT 2026-12-24 — awaiting merge & bundled `gtho-mcp` redeploy with OI-0300 phase A (LOCKED 2026-12-23; Tim card t2641s10410 7:02 PM ET: per field per season with cuttings listed; as harvested with DM beside it; on its own). Brief `session_briefs/OI-0299_HAY_HARVESTED_LOCKED_2026-12-23.md`. `FOR-9`, Reports → Hay harvested tab, connector read `hay_harvested_by_field` (`TOOL_VERSION` `'16'`). |
| OI-0318 | Plain labels on the guided setup upload mapping, row and preview cards (today they show raw field names such as `tag_num`) | **LIVE** at `b2026-12-23.1658-2814ef6` (PR #779, `2814ef6d200692de9b3b2bc2d425c7b8fe9dd6ec`, FF-merged 11:48:35 AM ET; Pages run `51386270821` succeeded 11:58:14 AM ET) 2026-12-23. Mapping card and draft table headers use one shared plain-label helper. Client-only; no SQL. See the OI-0318 section. |
| OI-0319 | Make the frozen card plan on `onboarding_file_mappings.plan` write-once (owner can edit it by direct REST today) | **CLOSED: superseded by D3-M1 (068 released Dec 14, 2026).** Confirm writes `plan: null` and nothing a farmer sees reads `plan`. No SQL. Reopen if the D3a card path returns. See the OI-0319 section. |
| OI-0320 | `freezePlan` is quadratic at confirm (recomputes the card runs for each listed row) | **CLOSED: superseded by D3-M1 (068 released Dec 14, 2026).** `freezePlan` runs only on the D3a card path, which the draft replaced. No code change. Reopen if the D3a card path returns. See the OI-0320 section. |
| OI-0327 | Zone-unsafe tests: on main `c3ebe545`, a whole-suite run under TZ=Europe/Berlin fails 14 tests in 5 files (`feed-bars-measured-655`, `multi-paddock-forage`, `rotation-calendar`, `dmi-chart-context`, `oi-0254-timeline-canvas`), and TZ=Australia/Sydney fails 20 tests in 10 files. Make these tests zone-safe | **DONE — LIVE at `b2026-12-23.1732-a516eb0` (PR #780, `a516eb04`, branch `fix/oi-0327-0228-tz-tests-ui-ids-r1`), merged Dec 23, 2026, 12:21 PM ET** (2026-12-23). Tests only; no SQL. Three UTC+14 (`Pacific/Kiritimati`) failures are unchanged app bugs, tracked as OI-0360: the lactation example's noon-UTC birth, and a birth stored as noon UTC so the dam reads dry on that calendar day in UTC+14. |
| OI-0360 | UTC+14 noon-Z day shift: a calving stored as `<birthDate>T12:00:00Z` (`calving-sync.js`) or a noon-UTC `calvedAt` reads as the next calendar day in `Pacific/Kiritimati` (UTC+14), so lactation `since` moves +1 day | **BUILT in this PR — awaiting merge and the later redeploy card** (2026-12-30). A `calvedAt` at exactly noon UTC reads as its UTC date in every zone. Earlier: **OPEN — P3 follow-up** 2026-12-23 (Design option (a), 11:19 AM ET). Three `Pacific/Kiritimati` failures in `calc-examples.test.js` (`ANI-LAC`), `oi-0293-lactation.test.js` and `oi-0353-herd-field-workflow.test.js`. App behavior, not a test problem; OI-0327 leaves them honest (no `TZ` pin, no skip). Needs a Design decision before any `src/` change. |
| OI-0362 | Mobile Member Management layout and plain role badges | **LIVE at `b2026-12-23.1833-7dc31bf`** (PR #781, `7dc31bf3`, branch `feat/oi-0362-mobile-member-mgmt-r1`) 2026-12-23. At 699px and narrower, each member row stacks the person above the buttons, scoped to the Member Management sheet. At 700px and wider the row stays side by side. Role badges read Owner, Admin and Team Member. The you, pending and DEV chips are unchanged. Client-only: no migration, no schema bump, no edge redeploy. See the OI-0362 section. |
| OI-0363 | 100% stored feed (no_pasture) stay treated as mixed — Home card badge, Move wizard empty close observation, Move Step 3 hint | **LIVE at `b2026-12-23.2059-53994ce`** (PR #783, `53994ce5`, branch `fix/oi-0363-no-pasture-badge-hint`, Design PASS `#4843`, Forgejo FF-merge Dec 23, 2026, 3:51:12 PM ET; Pages run `51435298847` succeeded 3:59:42 PM ET) 2026-12-23. Tim `t2609u` (Dec 23, 2026, 2:02 PM ET) reported a bale-graze stay treated as mixed. Decision `t2612s10306` (Dec 23, 2026, 2:11 PM ET) Option A: fix the Home card badge, skip the empty close observation, and show the previous-stay hint on any land destination with the checkbox left unticked. Client-only. See the OI-0363 section. |
| OI-0364 | Next season does not move forward on farms with gaps between seasons | **CLOSED — fixed in this PR, awaiting merge** 2026-12-30. Found in #861 review `#5329`, present before #861. The shared `stepHayHarvestedSeason` builds Next from the farm's configured start month and day in the following year, so Next reaches the next defined season on Hay harvested and the seven reports that use the shared period bar. The Response tab is unchanged. The #861 one-year fallback in the outside-season count is replaced by that step, which also counts the Feb 29 gap correctly. Hay harvested shows "Latest season: Next season is not available yet." under a disabled Next. Adds a connector parity test for `outside_season_rows` and replaces the always-passing nutrient assertion. No migration. `TOOL_VERSION` stays `'16'`. A later redeploy of `gtho-mcp` and `gtho-onboarding` is a Tim card. See the OI-0364 section. |
| OI-0365 | Move Feed Transfer ignores a feed check later than noon on the move day when the move time is blank, and asks for a choice on settled lines | **CLOSED — fixed in this PR, awaiting merge** 2026-12-31. Move date and time default to the farm-local moment Move opens and stay editable. Feed Transfer, the Save check and the close reading use the shown time; a blank time on today counts as now, and a blank time on a past day stays noon. Lines settled by a feed check that day are read-only and write nothing. If every line is settled, the step says "All feed settled by today's feed check — nothing to transfer." A backdated move keeps the as-of-time result and notes a later check. The hint says "In the paddock at the move time". R8–R12 link Date Out/Time Out with Start Date/Start Time both ways and reject a mismatch on Save. R13 (Tim t2857u, Design ask-fukx63) keeps every entered Move value across Back and Next. Seven earlier prod gap or overlap moves are a separate review and are not changed here. No migration. No redeploy. See the OI-0365 section. |
| OI-0366 | Move Feed Transfer forces leftover feed to be all moved or all residual; record residual and moved separately | **CLOSED — fixed in this PR, awaiting merge** 2026-12-31. Each open Feed Transfer line shows the read-only in-paddock amount and two blank inputs, Left as residual and Moved to new paddock, plus Eaten since last check. Both blank blocks Save; one blank counts as 0. Residual plus moved above the in-paddock amount blocks Save. The close reading stores residual plus moved, and only the moved amount is transferred. Fertility residual credit subtracts feed carried out right after the close. #863 settled lines, linked times, and Back/Next stay. No migration. A later redeploy of `gtho-mcp` and `gtho-onboarding` is a Tim card, because both bundle `hay-credit.js`, and does not block merge. |

## Archived entries (closed, shipped, resolved or superseded before January 2027)

### #630 — First-time invited-user signup landing (Option B)

**Added:** 2026-12-23 | **Area:** auth / invites | **Priority:** 074 applied, released by this PR

**Status:** **074 APPLIED on prod (ledger #64 `20261223153701`, 10:37:01 AM ET; Tim card t2601s10255) — released by this PR, awaiting merge and the dual edge redeploy.** Brief [ISSUE_630_INVITE_LANDING_OPTION_B_2026-12-23.md](session_briefs/ISSUE_630_INVITE_LANDING_OPTION_B_2026-12-23.md). Tim t2595s10209: keep copyable shareable invite links (`#invite={uuid}`). No emailed invites. The link format, the member-management invite UI, and email sending are unchanged. Option B (t2597s10218): an invite link opens Create your account, with Already have an account? Log in still on the card. While 74 was held, the page used generic copy and empty editable fields. 074 is applied, and this release PR releases 74, so the farm name and the invited email prefill turn on once this release is live. `claim_pending_invite` then matches the invite email without regard to case. This release PR sets `RELEASED_SCHEMA_VERSION = 74` and `HELD_SCHEMA_VERSIONS = []`. `gtho-mcp` and `gtho-onboarding` are redeployed together after this release merges and is live (Tim card t2601s10255).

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

### OI-0299 — Hay harvested per field (new work)

**Added:** 2026-12-10 | **Area:** harvest / feed calcs / connector | **Priority:** Tim card t2106s8426 Q2, 9:13 AM ET, via Orchestrator

**Status:** **MERGED (PR #789, `ca9b9ba1`) — live on `gtho-mcp` v32** (deployed from `be4d3846`, PR #790 hotfix, 4:23:11 AM ET Dec 24, 2026; v31 from `ca9b9ba1` failed to boot with HTTP 503 `BOOT_ERROR`). Locked brief `session_briefs/OI-0299_HAY_HARVESTED_LOCKED_2026-12-23.md` (PR #789 F5). Earlier status: BUILT 2026-12-24 — awaiting merge & bundled `gtho-mcp` redeploy with OI-0300 phase A (LOCKED 2026-12-23; Tim card t2641s10410, 7:02 PM ET: per field per season with cuttings listed; as harvested with DM beside it; on its own; brief `session_briefs/OI-0299_HAY_HARVESTED_LOCKED_2026-12-23.md`).


**Follow-ups (2026-12-30):** F1 gap-dated harvests are counted in `outsideSeasonRows` / `outside_season_rows` on the season just before the gap and shown as a text note. F4 shows the undated count in the same note. F3 sorts fields with no name last. F6 `dm_pct_source` on a weight-missing line works as intended, no change. `valueBatchQuantity` treats a missing DM % as unknown (`ok: false`) so the farm nutrient balance skips and counts it, never as 0. Brief `session_briefs/FOLLOWUPS_789_F1_OI0360_2026-12-30.md`.

**Scope stub (not a spec, no formula):** the Harvest screen (`src/features/harvest/`) records `harvest_events` (date) and `harvest_event_fields` (field `location_id`, `feed_type_id`, `quantity`, `weight_per_unit_kg`, `dm_pct`, `cutting_number`, linked `batch_id` into stored feed). A per-field harvested-DM figure would likely sum those rows per field and period, using the batch's conversion or nutritional profile (`batches`, `batch_nutritional_profiles`) when a row has no weight or DM %, and field area (`locations.area_hectares`) for per-acre. Open questions for Tim: per field total, per cutting, or per season? As-fed or DM? Which fallback when weight or DM % is missing (unknown vs batch conversion)? Is it part of a "DM removed" total with grazed pasture DM, or shown on its own? Should it be an assistant read (yes under t2103u, once built)? Answered t2641s10410: grouping A, units B, pairing A. Fallback = `valueHarvestRow` (Design). Assistant read = yes (t2103u).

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
