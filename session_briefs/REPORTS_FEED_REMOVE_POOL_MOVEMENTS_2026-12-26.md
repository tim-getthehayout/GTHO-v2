# Feed & DMI report: remove the unlabeled pool movements / residuals list (LOCKED)

**Status:** LOCKED (Dec 26, 2026, ~9:25 AM ET). Ready for GTHO Build off `main` `efb86e7791176485df1af926f408f87424ca7c02` (PR #812 merged and live, stamp `b2026-12-26.1331-efb86e7`).
**Source:** Tim asked on `#/reports/feed` (`t2696u`, Dec 26, 2026, 9:15 AM ET, desktop): "What is the intention of this list of feed on the DMI by group report?" He then chose Option A (`t2699u`, Dec 26, 2026, 9:19 AM ET), relayed by Orchestrator `ask-xjn4px`: "lets remove that from the report".
**Base:** `main` `efb86e7791176485df1af926f408f87424ca7c02`. Every `file:line` below was read from that tree (box clone `/workspace/gtho-test/sha-efb86e779117`, HEAD `efb86e77…`, clean).
**Branch:** one branch, `fix/reports-feed-remove-pool-movements`.
**Surface:** Client UI (`src/features/reports/index.js`), unit tests and docs only. Allowed files: `src/features/reports/index.js`, `tests/unit/manual-feed-pools.test.js`, `tests/unit/oi-0228-no-internal-ids.test.js`, `tests/unit/oi-0352-app-updates-whats-new.test.js`, `tests/unit/mobile-header-pwa-pr-a.test.js`, `src/data/release-notes.js`, `PROJECT_CHANGELOG.md`, `session_briefs/REPORTS_FEED_REMOVE_POOL_MOVEMENTS_2026-12-26.md`. Zero diffs under `src/features/events/`, `src/features/feed/`, `src/styles/`, `src/i18n/`, `supabase/`, `src/features/onboarding/`, or `stored-feed-budget.js`. `RELEASED_SCHEMA_VERSION = 75` (`src/data/schema-release.js:30`), `HELD_SCHEMA_VERSIONS = []` (`:219`), `TOOL_VERSION = '16'` (`src/features/connector/server/config.js:21`) unchanged. No SQL, no migration, no prod data writes, **no `gtho-mcp` or `gtho-onboarding` redeploy**.
**Import check (Design, `efb86e77`):** static import walk from `supabase/functions/gtho-mcp/index.js` (181 modules) and `supabase/functions/gtho-onboarding/index.js` (212 modules). Neither reaches `src/features/reports/index.js` or `src/data/release-notes.js`. (Both reach `src/features/reports/farm-nutrient-format.js`, which this change does not touch.)
**Open questions:** none.

---

## 1. What the list is (verified)

On `#/reports/feed`, `renderFeedDmiTab()` (`src/features/reports/index.js:262`) draws, between the three TOTALS cards and the **DMI BY GROUP** heading, one plain line for every feed entry whose `kind` is `pool_carry` or `pool_removal`:

```js
// src/features/reports/index.js:312-318
  for (const row of feedEntries.filter(row => row.kind === 'pool_carry' || row.kind === 'pool_removal')) {
    const name = getById('feedTypes', row.feedTypeId)?.name || '?';
    const tail = isResidualRow(row, { checks: feedChecks, entries: feedEntries })
      ? t('pool.leftAsResidual')
      : poolMovementWord(row.kind);
    wrap.appendChild(el('div', { 'data-testid': `report-pool-movement-${row.id}`, className: 'form-hint' }, [`${row.date} ${row.time || ''} · ${name} · ${row.unitSnapshot ? feedQuantityLabel(row.quantity, row.unitSnapshot) : row.quantity} · ${tail}`]));
  }
```

- It is a raw history of feed-pool movements: hay carried into an event (`pool_carry`, "moved in"), hay moved out (`pool_removal`, "moved out"), and hay left on the paddock as residual (a `pool_removal` row that `isResidualRow` matches, "Left as residual"). It came in with the event feed pools work (`958f1ea9`, Nov 10, 2026), which printed the raw `kind` and `transferId`; PR #780 (`3f1ebf92`, Dec 23, 2026) swapped those for the farmer words.
- Why it looks the way Tim saw it: the loop has no `sectionHeading`, so there is no label. The line never includes the location or event name. Rows come in `getAll('eventFeedEntries')` store order, not date order. The time is printed raw as `row.time`, so a stored time with milliseconds shows as `12:02:00.001`.
- These rows are not deliveries. `reportFeedEntryTotals(...)` (`:235-260`) already handles them on its own: residual rows are skipped (`:241`), `pool_removal` is subtracted and `pool_carry` added in `totalDmKg` (`:246`), and only `inventory_feeding` (or legacy unstamped) rows go into `costEntries` (`:250-251`, `:256`). **Total Feed Delivered** counts only `inventory_feeding` rows (`:298`). Removing the list changes no number.
- The same movements and residuals still show on each event's own detail sheet: `src/features/events/detail.js:837-839` (feed entries, with `poolMovementWord` and "Left as residual") and `:965` (feed check rows tagged "Left as residual"). Those stay as they are.

## 2. Imports and callers (audit)

Imports in `src/features/reports/index.js` (`:1-32`) after deleting `:312-318`:

| Import | Line | Used elsewhere in the file? | Action |
|---|---|---|---|
| `poolMovementWord` from `../feed/pool-movement-label.js` | 27 | No, only `:316` | **Remove the import line** |
| `feedQuantityLabel` from `../../utils/feed-units.js` | 32 | No, only `:317` | **Remove the import line** |
| `isResidualRow` from `../../calcs/feed-residual.js` | 2 | Yes, `reportFeedEntryTotals` `:241` | Keep |
| `getById` (with `getAll`) from `../../data/store.js` | 7 | Yes, `:328`, `:520`, `:606`, `:790` | Keep |
| `formatShortDate` | 26 | Yes, `:449`, `:731` | Keep |
| `t` | 6 | Yes, throughout | Keep |

- `feedChecks` (`:288`) stays: it is passed to `reportFeedEntryTotals` at `:289`.
- `eslint` `no-unused-vars` is set to `'warn'` (`eslint.config.js:44`), so a leftover import would not fail `npm run lint`, but both import lines must still be removed so lint output stays clean.
- `src/features/feed/pool-movement-label.js` **stays**. It is still imported by `src/features/events/detail.js:34` (used at `:837`) and by `tests/unit/oi-0228-no-internal-ids.test.js:9` (used at `:155-156`).
- `feedQuantityLabel` (`src/utils/feed-units.js`) stays; many other files use it.
- i18n keys `pool.movedIn`, `pool.movedOut`, `pool.leftAsResidual` (`src/i18n/locales/en.json:47`) stay; the detail sheet uses them.
- No CSS rule mentions `report-pool-movement`.

## 3. Existing tests that assert on the list (audit)

Only two tests read `report-pool-movement-*`:

1. `tests/unit/manual-feed-pools.test.js:38`, `it('batchless returned-feed history is visible in mounted detail and reports, without inventory edit controls', …)`. It calls `renderReportPage(root,'feed')`, then `root.querySelector(`[data-testid="report-pool-movement-${removal.id}"]`).textContent`, and expects `'hay'` and `'moved out'`, and not the transfer id. After removal the query returns `null`, so reading `.textContent` throws. The same test then checks the event detail sheet (`detail-feed-entries` contains `'moved out'`, not the transfer id, not `'pool_removal'`).
2. `tests/unit/oi-0228-no-internal-ids.test.js:154-195`, `it('transfer rows say moved in or moved out and hide the transfer id', …)`. It checks `poolMovementWord` directly (`:155-156`), checks the detail sheet (`:176-184`), then calls `setReportsTab('feed')` (in `beforeEach`, `:45`) and `renderReportsScreen(root)` (`:188`), and reads `report-pool-movement-12121212-…` and `report-pool-movement-13131313-…` (`:189-190`), expecting `'moved in'` / `'moved out'` and no transfer id (`:191-194`). After removal those become `''` and the `toContain` checks fail.

Checked and **not** affected (no assertion on the list): `tests/e2e/smoke.spec.js:302` (only checks `reports-feed-dmi` is visible), `tests/unit/reports-hub-phase-0.test.js` (routing only), `tests/unit/reports-hub-phase2.test.js`, `tests/unit/stored-forage-scorecard-377.test.js`, `tests/unit/feed-budget-nav-507.test.js`, `tests/unit/oi-0353-herd-field-workflow.test.js`, `tests/unit/calc-primitives-part-b.test.js`, `tests/unit/oi-0344c-farm-report.test.js`. `reportFeedEntryTotals` tests (`tests/unit/stamped-feed-row-615.test.js:331-370`, `tests/unit/stored-forage-dm-facts.test.js:36-48`, `tests/unit/oi-0350-feed-event-workflow.test.js:416-417`) stay untouched. No snapshots reference the list.

**Release-notes pins (correction to the handoff note):** keeping `id: '2026-12-26'` is not enough on its own. Adding a bullet to that entry breaks three pins that check its content:
- `tests/unit/oi-0352-app-updates-whats-new.test.js:273-281` holds an exact copy of the entry, compared with `expect(RELEASE_NOTES).toEqual(expected)` at `:376`.
- `tests/unit/oi-0352-app-updates-whats-new.test.js:604`: `expect(latest.querySelectorAll('li').length).toBe(1)`.
- `tests/unit/mobile-header-pwa-pr-a.test.js:83`: `expect(first.highlights).toHaveLength(1)`.

These three assertions must be updated (section 5). The id, date and title pins stay as they are.

## 4. Required change: `src/features/reports/index.js`

1. Delete lines `312-318` (the `for` loop) and one of the blank lines around it, so the **Total Feed Cost** card (`:306-310`) is followed by a single blank line, then `// Group-by-group DMI breakdown` and `sectionHeading(t('reports.dmiByGroup'))`.
2. Delete `import { poolMovementWord } from '../feed/pool-movement-label.js';` (`:27`).
3. Delete `import { feedQuantityLabel } from '../../utils/feed-units.js';` (`:32`).
4. Change nothing else: `reportFeedEntryTotals(...)` (`:235-260`), the TOTALS heading and three cards (`:295-310`), the empty state (`:281-284`), and DMI BY GROUP (`:320-359`) stay byte-identical apart from line shifts.

Result: on `#/reports/feed`, **TOTALS** (Total Feed Delivered, Total DM Consumed, Total Feed Cost) is followed directly by **DMI BY GROUP**, and no `[data-testid^="report-pool-movement-"]` element exists.

## 5. Tests

- `tests/unit/manual-feed-pools.test.js:38`: replace the three report assertions with: `root.querySelector('[data-testid="reports-feed-dmi"]')` is not null; `root.querySelectorAll('[data-testid^="report-pool-movement-"]')` has length 0; `root.textContent` does not contain `'moved out'` and does not contain `removal.transferId`; `reports-feed-total-deliveries`, `reports-feed-total-dm` and `reports-feed-total-cost` are present. Keep every detail-sheet assertion unchanged (`moved out` still shown there, no transfer id, no `pool_removal`). Rename the test to say the history is visible in mounted detail and not listed on the Feed report, if the name is changed at all.
- `tests/unit/oi-0228-no-internal-ids.test.js:186-194`: replace the report block with: `root.querySelectorAll('[data-testid^="report-pool-movement-"]')` has length 0; `root.textContent` does not contain `'moved in'`, `'moved out'`, `TRANSFER`, or `'aaaaaaaa-bbbb'`; the three TOTALS cards and the DMI BY GROUP heading are present. Keep `:155-156` (`poolMovementWord`) and the detail-sheet checks `:176-184` unchanged.
- Totals still behave the same: in one of the two updated tests (or a small new test in the same file), with a seeded `inventory_feeding`, `pool_carry`, `pool_removal` and residual row, assert `reports-feed-total-deliveries` counts only the `inventory_feeding` row and `reports-feed-total-dm` equals the value from `reportFeedEntryTotals(getAll('eventFeedEntries'), getAll('batches'), getAll('eventFeedChecks'))` (residual excluded, `pool_removal` subtracted). Do not change `reportFeedEntryTotals` or its existing tests.
- Release notes pins:
  - `tests/unit/oi-0352-app-updates-whats-new.test.js`: add the new bullet (section 7) to the expected `2026-12-26` highlights (`:278-280`); change `:604` from `toBe(1)` to `toBe(2)`.
  - `tests/unit/mobile-header-pwa-pr-a.test.js:83`: change `toHaveLength(1)` to `toHaveLength(2)`. Keep `:84-85` (title and first bullet) unchanged.
- Event detail sheet tests stay untouched and must pass.
- Box full suite (`/workspace/gtho-test/run-pr.sh`) in `UTC` and `America/New_York`, both PASS. Writer checks: `--check`, `lint` (no new `no-unused-vars` warnings in `src/features/reports/index.js`), `build`, `gen-calc-index --check`, `bundle-onboarding-cards --check`, `bundle-onboarding-prompt --check`, `test:hooks`, secret scan.

## 6. Playwright evidence

`390×844` and `1280×800` on `#/reports/feed`, with seeded `inventory_feeding`, `pool_carry`, `pool_removal` and residual rows (the kinds that produced Tim's list):
- Screenshot at each size showing **TOTALS** (Total Feed Delivered, Total DM Consumed, Total Feed Cost) followed directly by **DMI BY GROUP**, with no movement or residual lines between them.
- `measurements.json` records, for each size: `reportPoolMovementCount: 0` (count of `[data-testid^="report-pool-movement-"]`), the order of the TOTALS cards and the DMI BY GROUP heading, the three totals' text, `consoleErrors: []`, `pageErrors: []`.
- One event detail sheet screenshot (either size) showing `moved in` / `moved out` / `Left as residual` still present there.

## 7. Docs

- Bundle `session_briefs/REPORTS_FEED_REMOVE_POOL_MOVEMENTS_2026-12-26.md` verbatim in the PR.
- `PROJECT_CHANGELOG.md`: one new row at the top of the table, above the 2026-12-26 PR #812 row, same style: `| 2026-12-26 | GTHO Build: **Feed & DMI report drops the unlabeled pool movements list.** The Feed & DMI report no longer lists feed moved in, moved out, or left as residual between TOTALS and DMI BY GROUP. Those movements and residuals still show on each event's detail, and the totals are unchanged. Client UI and tests only, no SQL, no migration, `RELEASED_SCHEMA_VERSION` stays 75, no `gtho-mcp` redeploy. Brief `session_briefs/REPORTS_FEED_REMOVE_POOL_MOVEMENTS_2026-12-26.md`. | files |`.
- `src/data/release-notes.js`: keep the `2026-12-26` entry's `id`, `date` and `title` (`'Backdated feed checks ask for a time'`) unchanged, and add a second highlight after the existing one: `"The Feed & DMI report no longer lists feed that moved in, moved out, or was left as residual between the totals and DMI by group. Those lines still show on each event's detail."` No issue numbers, PR numbers, file paths or dates (release-note guards, `tests/unit/oi-0352-app-updates-whats-new.test.js:48-56`). Leave the 2026-12-25 and older entries as they are.
- PR body docs block: `Docs: session_briefs/REPORTS_FEED_REMOVE_POOL_MOVEMENTS_2026-12-26.md`. No personal emails or secrets.

## 8. Gates

Design PASS is the merge gate (code PR). No Tim card for merge or publish. No migration, prod data write or go-live step.
