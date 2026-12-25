# #441 polish batch: herd_intake started_units, PR #798 #4950 polish, PR #803 tidy notes (LOCKED)

**Status:** LOCKED (Dec 25, 2026, ~9:10 AM ET). Ready for GTHO Build off `main` `b867272cae30a5728f94b7ba66af1548223c5c86` (PR #804 merged and live, stamp `b2026-12-25.1353-b867272`).
**Source:** Orchestrator, Dec 25, 2026, after PR #804 went live: next unblocked `#441` batch = (1) PR #790 `herd-intake.js` `started_units` bug, (2) PR #798 `#4950` non-blocking polish, (3) PR #803 `#4989` tidy notes. Leave "Blended feed" (`pool.blended`) untouched: Tim has open decision card `t2685s10624`.
**Base:** `main` `b867272cae30a5728f94b7ba66af1548223c5c86`. Every `file:line` below was read from that tree (box checkout `/workspace/gtho-reviews/pr804/head-b867`, `git rev-parse HEAD` = `b867272c…`). Forgejo `main` confirmed `b867272cae30a5728f94b7ba66af1548223c5c86`; 0 open PRs.
**Branch:** one branch, `fix/polish-herd-intake-798-803`.
**Scope:** one code PR: connector server read (`src/features/connector/server/herd-intake.js`), report CSV numbers, tests, and docs. No SQL, no migration, no schema bump (`RELEASED_SCHEMA_VERSION` stays 75, `HELD_SCHEMA_VERSIONS` stays `[]`), `TOOL_VERSION` stays `'16'`, no prod data writes. **Deploy note:** `herd-intake.js` is bundled into the `gtho-mcp` edge function (`supabase/functions/gtho-mcp/index.js` → `mcp.js` → `tools.js` → `named-reads.js` → `herd-intake.js`). Merging changes nothing live for Farm Assistant until `gtho-mcp` is redeployed. That redeploy is a separate go-live step after merge and follows the existing Tim-card rule for go-live steps. `herd_intake` is connector-only (`tools.js:51` `CONNECTOR_ONLY_TOOL_NAMES`), so `gtho-onboarding` does not serve it. Build does not deploy.
**Open questions:** none (see §6).

---

## 1. herd_intake `started_units` (DMI-1a) reads 0 after a feed check

### 1.1 Where (current lines on `b867272c`)
The PR #790 review (`#4894`) cited `herd-intake.js:360,362`. Reports Hub Phase 1 (`b3880a7c`) later removed 71 lines above this block, so on `b867272c` the block is:

`src/features/connector/server/herd-intake.js`
- `:284-285` comment.
- `:286-288` latest check by `rowInstant(c.date, c.time)` descending (fixed by PR #790; keep).
- `:289` `latestItems` = items of that one latest check.
- `:290` `const lastCheckRemaining = latestItems.reduce((s, ci) => s + (Number(ci.remainingQty) || 0), 0);`
- `:291-293` `newEntriesSinceCheck = latestCheck ? evEntries.filter((e) => String(e.fedAt || '') > String(latestCheck.checkedAt || '')).reduce((s, e) => s + (Number(e.quantity) || 0), 0) : evEntries.reduce((s, e) => s + (Number(e.quantity) || 0), 0);`
- `:294` `const startedUnits = dmi1aFn({ lastCheckRemaining, newEntriesSinceCheck });`
- `:371` `started_units: startedUnits,` (event scope only).

### 1.2 Root causes (verified)
Mapped rows come from `fromSupabaseShape` (`read-rows.js:4,61`).
- `event_feed_check_items` maps `remainingQuantity` (`src/entities/event-feed-check-item.js:15`). There is no `remainingQty`, so `:290` always adds 0.
- `event_feed_entries` carry `date` + `time` (`event-feed-entry.js:21-22`), no `fedAt`. `event_feed_checks` carry `date` + `time` (`event-feed-check.js:7-8`), no `checkedAt`. So `:292` compares `'' > ''`, which is false, and adds nothing whenever a check exists.
- Design probe on `b867272c` (`herd_intake`, event scope, one 4-bale delivery Nov 11, check Nov 17 12:04 reading 0.66): `started_units` = **0** for check-after-delivery, check-then-delivery, same-stamp delivery, and removal-after-check. With no check: 4 (correct for deliveries only). No test asserts `started_units` today.

### 1.3 Other defects in the same block (verified)
A pure rename is not enough. The same block also gets these wrong:
1. **Partial latest check.** `:289` uses only the items of the single latest check header. A check can represent only some pools ("A partial header replaces ONLY represented pools", `src/calcs/feed-pools.js:136`). Probe: pool f1 checked Nov 17 (0.66) with 1 bale delivered Nov 18; pool f2 last checked Nov 15 (1.5). Pool replay gives f1 `1.66` and f2 `1.5`. Using only the latest header loses f2's 1.5.
2. **Same-stamp delivery.** `:292` uses strict `>`. At an identical stamp, checks sort BEFORE entries (OI-0350, Tim `t2511u` #4; `feed-pools.js:84-93`), and "A delivery at the check's stamp is after the check, so it still counts" (`feed-pools.js:95-98`, `entryIsAfterCheck` uses `>=`).
3. **Removals counted as positive.** `:292-293` add `quantity` regardless of `entryType`. Removals (`entryType: 'removal'`, including `pool_removal` / `pool_carry` moves) must subtract, as pool replay does (`feed-pools.js:110`, `sign`). Probe: no check, 4 delivered then 1 removed → `herd_intake` returns **5**; pool replay gives **3**.
4. **Residual rows.** A residual `pool_removal` tied to its check is ranked after that check, and the check already read 0 (`feed-pools.js:132-134`, `isResidualRow`). It must not be subtracted again.

### 1.4 Required behavior
DMI-1a (`src/calcs/feed-forage.js:139-160`, `V2_CALCULATION_SPEC.md` "DMI-1a: startedUnits Display"): `started_units = last_check_remaining + new_entries_since_check`. Under the pool model (schema ≥ 43; released 75), event feed is keyed by event, physical location and feed type (`feed-pools.js:1`).

- Compute `started_units` per pool, then sum the pools of the event into the existing single number `started_units`. Do not change the output shape or add fields.
- For each pool of the event:
  - **Anchor** = the latest check (by `rowInstant(date, time)`, checks ordered as `compareFeedRecords` orders them) that has at least one item in that pool. Not simply the latest check header of the event.
  - **No anchor:** started = Σ signed quantities of the pool's entries (delivery `+`, removal `−`).
  - **Anchor:** started = Σ `remainingQuantity` of the anchor check's items in that pool + Σ signed quantities of the pool's entries that are at or after the anchor (`entryIsAfterCheck`, `>=`), excluding residual rows (`isResidualRow`).
  - Pool identity uses `feedSnapshot(row, batches)` so legacy batch rows resolve their feed type (`src/calcs/primitives/feed-dm.js:58-71`).
- Equivalent shortcut allowed: the live pool quantity from `replayFeedPools({ eventId, entries, checks, items, batches, feedTypes })` (`feed-pools.js:125-148`) equals this value, because consumption between checks is only recorded by the next check. Design checked: check-then-delivery `2.66`, same-stamp `2.66`, removal-after `0.16`, residual `0`, partial check f1 `1.66` + f2 `1.5`, no-check with removal `3`. If Build uses replay, a pool whose `q` is `null` (unknown mass) must not be silently counted as 0; return `started_units: null` for that event in that case.
- Units: each pool contributes its own arithmetic quantity (`q`): count units for a count pool, canonical kg for a mass-based pool. Summing mixed units is the pre-existing single-number shape; do not add conversion or a per-pool breakdown.
- Keep: latest-check ordering for FED-7 (`:286-288`), the plausibility call, and `proposedCheck.checkedAt` at `:311` (dead but harmless; FED-7 keys on `proposedCheck.id`). Leave `as_of` handling as today (started_units is not window-filtered today).
- No product decision is needed: every rule above is already decided in the spec (DMI-1a) and the pool model (OI-0350 `t2511u` #4, partial headers, residuals, signed removals).

### 1.5 Acceptance
- Check after the only delivery: `started_units` = 0.66 (was 0).
- Check, then a later delivery of 2: 2.66.
- Delivery at the same date and time as the check: 2.66.
- Removal of 0.5 after the check: 0.16 (within float tolerance).
- Residual-marked zero check: 0.
- Partial latest check (1.3 item 1): 3.16.
- No check, 4 delivered: 4 (unchanged). No check, 4 delivered and 1 removed: 3 (was 5).
- Other `herd_intake` fields unchanged on the existing fixtures; FED-7 plausibility test still passes.

## 2. PR #798 `#4950` non-blocking polish

Posted `#4950` (Design PASS on PR #798, Dec 24, 2026, 5:22 PM ET), follow-ups verbatim:
> - `Old Archived Paddock` has no gap before `■ Archived` because the inserted space is dropped by `inline-flex` on `.reports-flag-row`. Icon and word are both present.
> - Archived pasture DM shows Not eligible, same as Pasture heat, while grazing deposition includes archived locations.
> - `tests/e2e/rotation-calendar.spec.js` card count updated to 15; e2e not run.
> - CSV converted weights keep floating-point tails (for example `50596.028999999995`).
> - Shown archived batches on Stored feed trace are not labeled Archived, same as Stored feed inventory.

| # | Item | State on `b867272c` | Action in this PR |
|---|---|---|---|
| a | Gap before `■ Archived` | **Already fixed.** Reports Hub Phase 3 (`7f16f473`, PR #800) added `gap: 6px;` to `.reports-flag-row`, now `src/styles/main.css:5382-5387`. Pinned by `tests/unit/reports-hub-phase3.test.js:438-445`. PR #800 review measured a 6px name-to-badge gap. | No code change. Screenshot proof only (§4). |
| b | Archived pasture `Not eligible` | `mapPastureForLocation` uses `isManagementLocation(location)` without archived (`src/calcs/map-heat.js:119`), and `isManagementLocation` returns false for archived unless `includeArchived` (`location-metrics.js:56-58`). So `pastureStatus` → `notEligible` (`src/calcs/location-report.js:44-45`, `:216`). Grazing deposition uses `includeArchived: true` (`location-report.js:221`). Brief `REPORTS_HUB_PHASES_LOCKED_2026-12-23.md` §4.1: pasture comes from `mapPastureForLocation`, "the same number as Locations and Pasture heat". | **No change.** It matches the map by the locked brief. Changing it would diverge from Pasture heat. |
| c | Unrun e2e card count | `tests/e2e/rotation-calendar.spec.js:133` expects `16`. Hub cards on `b867272c`: `src/features/reports/index.js:60-65` = 3 + 4 + 5 + 4 = **16**. The count is current (15 was Phase 2; Phase 3 raised it to 16). | **No code change.** Run the spec (§4) and record the result. |
| d | CSV float tails | `metricNumber` (`src/features/reports/report-table.js:131-140`) returns the converted number unrounded; `toCsv` writes `String(n)` for `type: 'number'` (`src/utils/csv.js:30-33`). Evidence CSV `location-report-375.csv`: `50596.028999999995`, `26.455439999999996`. | **Fix** (§2.1). |
| e | Archived batch label in Stored feed trace | Trace batch cell prints the name only (`src/features/reports/stored-feed-trace-report.js:82-84`); calc rows carry `archived` (`src/calcs/stored-feed-trace-report.js:90`). Stored feed inventory also shows no archived marker. §4.2 does not require one. | **No change.** Adding a marker is optional polish that nobody has decided, and doing it on trace alone would break parity with inventory. Not part of this PR; raise separately only if wanted. |

None of these touch "Blended feed" / `pool.blended` (`src/features/feed/pool-forms.js:26`).

### 2.1 CSV float tails: required behavior
- CSV contract (`REPORTS_HUB_PHASES_LOCKED_2026-12-23.md` §1.4): "Numbers are raw: plain decimals with a dot, no thousands separators, no unit text." Raw means unformatted, not binary noise.
- Remove binary floating-point artifacts from numeric CSV cells without losing real precision: normalize a finite numeric cell with **15 significant digits**, i.e. `Number(n.toPrecision(15))`, before `String(n)`. Do **not** round to a fixed number of decimals and do **not** use 12 significant digits (12 turns `123456789.12345679` into `123456789.123`).
- Checked: `50596.028999999995` → `50596.029`; `26.455439999999996` → `26.45544`; `0.30000000000000004` → `0.3`; `4646.236649997795` → `4646.2366499978`; `1/3` → `0.333333333333333`; `3e-7` stays `3e-7`; `0.000123456789123` unchanged; integers unchanged; negatives keep the sign and stay numeric (formula guard still exempts numeric cells).
- Where: either in `toCsv` for `type: 'number'` cells (covers every report CSV) or in `metricNumber`. Prefer `toCsv` so every numeric CSV cell is covered once. Empty/unknown stays an empty cell, never `0`.
- Screen numbers (`metricText`, `formatMeasure`) unchanged.

## 3. PR #803 `#4989` tidy notes

Posted `#4989` (Design PASS on PR #803, Dec 25, 2026, 6:57 AM ET), follow-ups verbatim:
> - Several released-ceiling suites now carry the same `validateBackup({ … schema_version: 75 }).valid).toBe(true)` assertion twice (the old "74 accepted" line was bumped to 75 next to the old "75 refused" line, which also became "75 accepted"). Harmless duplication; tidy in a later test PR.
> - `PROJECT_CHANGELOG.md` and the `schema-release.js` comment say "GTHO Design applies 075 on prod in parallel with this PR". 075 is already applied (ledger `20261225111412 batch_supplier`), so the wording is slightly stale. Not user-facing.

### 3.1 Duplicate "schema 75 accepted" assertion (test-only)
Remove the second of each identical consecutive pair. Keep the `76` refused line. 10 files:

| File | Duplicate lines |
|---|---|
| `tests/unit/additive-indexes-059-released.test.js` | 81–82 |
| `tests/unit/animal-lactation-periods-063-released.test.js` | 114–115 |
| `tests/unit/bot-connector-060-released.test.js` | 151–152 |
| `tests/unit/connector-share-members-061-released.test.js` | 93–94 |
| `tests/unit/connector-writes-064-released.test.js` | 91–92 |
| `tests/unit/insert-rls-057-released.test.js` | 65–66 |
| `tests/unit/member-rls-056-released.test.js` | 65–66 |
| `tests/unit/oi-0251-archived-metrics.test.js` | 258–259 |
| `tests/unit/onboarding-pr-d-065-released.test.js` | 94–95 |
| `tests/unit/todo-assign-to-all-062-released.test.js` | 111–112 |

(`tests/unit/setup-lifecycle-066-released.test.js:93` has only one; leave it.) No assertion meaning changes.

### 3.2 Stale "in parallel with this PR" wording (comment/doc text only)
- `PROJECT_CHANGELOG.md:9` (schema-75 release row): "GTHO Design applies 075 on prod in parallel with this PR." The same row also says `gtho-mcp` and `gtho-onboarding` "are redeployed together by GTHO Design after this PR merges and is live".
- `src/data/schema-release.js:211` (comment): "GTHO Design applies 075 on prod in parallel with this PR." Lines `:215-216` say the functions "read the ceiling only after both are redeployed together".

Required: reword so it is clear the rollout is complete. Facts: migration 075 is applied on prod (ledger `20261225111412 batch_supplier`); schema 75 is released; `gtho-mcp` (v33) and `gtho-onboarding` (v26) are live at ceiling 75. Suggested wording (Build may vary wording, not facts): "Migration 075 was applied on prod (ledger `20261225111412 batch_supplier`). After this release went live, `gtho-mcp` (v33) and `gtho-onboarding` (v26) were redeployed and are live at ceiling 75."

**No code, logic, or constant change:** `RELEASED_SCHEMA_VERSION = 75` (`schema-release.js:30`), `HELD_SCHEMA_VERSIONS = []` (`:218`), `TOOL_VERSION = '16'`. Comment lines only in `schema-release.js`.

## 4. Tests and evidence
- **Unit, herd_intake:** new tests (for example `tests/unit/connector/herd-intake-started-units.test.js`) through `runToolCall` `herd_intake`, event scope, covering every case in §1.5, with DB rows in ascending and descending order. Existing `tests/unit/connector/herd-intake-plausibility.test.js` and `tests/unit/connector/*` stay green. Run these in UTC, America/New_York and Pacific/Auckland (date/time ordering).
- **Unit, CSV:** `50596.028999999995` → `50596.029`, `26.455439999999996` → `26.45544` in a report CSV; a value with real precision (`1/3`, `4646.236649997795`) keeps 15 significant digits; small magnitudes (`3e-7`) and integers unchanged; empty stays empty; negative numeric cells unchanged in sign and not quote-prefixed. Existing `tests/unit/csv.test.js` and reports hub phase 1/2/3 CSV tests stay green (update only exact-string expectations that contained a binary tail).
- **Ceiling tests:** the 10 files in §3.1 pass with one "75 accepted" line each; `76` still refused.
- **e2e:** run `npx playwright test tests/e2e/rotation-calendar.spec.js` on the box and record pass/fail and exit code. `tests/e2e/rotation-calendar.spec.js:133` must see 16 cards.
- **Full box suite:** `/workspace/gtho-test/run-pr.sh <branch or SHA> UTC America/New_York`. Tests run on the box, not on OmarchyHomelab.
- **Exit codes:** the suite logs do not print numeric exit codes. Record each command's exit code explicitly (for example append `; echo "exit=$?"` to the log, or list them in the PR body) for lint, build, each vitest zone, and the e2e run.
- **Playwright screenshots at 390×844:** Location report showing an archived location with `■ Archived` (gap visible between the name and the marker) and an archived pasture row showing `— △ Not eligible`; Stored feed trace with Show archived on (archived batch shown as today, no new label). Include imperial; metric optional. Record `consoleErrors` / `pageErrors`.
- Color-vision rule: no status in this PR relies on color alone; existing markers keep icon + text (`■ Archived`, `△ Not eligible`).

## 5. Non-goals and hard exclusions
- **"Blended feed" (`pool.blended`, `src/features/feed/pool-forms.js:26`) is untouched.** Tim's decision card `t2685s10624` is open. Do not edit `pool-forms.js`, `feed-pools.js` display memory, or any pool label wording. Importing `replayFeedPools` read-only is allowed.
- No schema, migration, SQL, or prod data change. No `RELEASED_SCHEMA_VERSION`, `HELD_SCHEMA_VERSIONS`, or `TOOL_VERSION` change. No edge-function deploy by Build.
- No change to archived pasture `Not eligible` (§2b), no new archived-batch label on Stored feed trace or Stored feed inventory (§2e), no CSS change for the already-fixed gap (§2a).
- No change to screen number formatting.
- Out of scope, noted for later: `herd-intake.js:311` dead `proposedCheck.checkedAt`; `rowInstant` hour padding (PR #790 follow-ups 3–4); `src/features/connector/server/stored-feed-budget.js:145-148` passes `fedAt`, `unitWeightKg`, `dmPercent`, which mapped feed entries/batches do not carry, into FED-2 (possible sibling field-name bug, not verified here, not in this batch).
- Design docs (`V2_*.md`, `OPEN_ITEMS.md`, `PROJECT_STATUS.md`) are read-only for Build.

## 6. Open questions
None. §2b and §2e are settled as "no change" by the locked Reports Hub brief and current parity. The `gtho-mcp` redeploy after merge is a separate go-live step under the existing Tim-card rule, not a design question.

## 7. `## Docs` block for the PR
Build copies this locked brief verbatim to `session_briefs/POLISH_BATCH_HERD_INTAKE_798_803_2026-12-25.md` and adds a `PROJECT_CHANGELOG.md` row at the top for this PR (in addition to the §3.2 wording fix on the schema-75 row).

```
## Docs
Docs: Design brief session_briefs/POLISH_BATCH_HERD_INTAKE_798_803_2026-12-25.md (#441 batch: herd_intake started_units DMI-1a fix; PR #798 #4950 polish, CSV float tails only; PR #803 #4989 tidy notes, duplicate schema-75 ceiling asserts and stale "in parallel with this PR" wording in PROJECT_CHANGELOG.md and the schema-release.js comment). No SQL, no migration; RELEASED_SCHEMA_VERSION stays 75. herd_intake change reaches Farm Assistant only after a separate gtho-mcp redeploy.
```
