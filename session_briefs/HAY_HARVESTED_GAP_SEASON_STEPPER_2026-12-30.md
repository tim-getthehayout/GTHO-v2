# Hay harvested: "Next season ›" on farms with gaps between seasons

**Status:** LOCKED (ready for build). GTHO Design, Wednesday Dec 30, 2026.
**Source:** Design review of PR #861, Forgejo comment `#5329`. The bug existed before #861.
**Base:** live main `031d05af690b683176150304407689715c78fc48` (`031d05af`). Line numbers below refer to this commit. Box tree: `/workspace/gtho-test/sha-031d05af690b`. `RELEASED_SCHEMA_VERSION = 81`, `HELD_SCHEMA_VERSIONS = []`.
**Branch:** `fix/hay-harvested-gap-season-stepper`, cut from current `main`. **One small PR** on one branch, including the two #861 test follow-ups.
**Scope:** no migration, no `supabase/` change, no production data write, no driver publish, no edit to connector files. Schema stays 81. `TOOL_VERSION` stays `'16'` (see §3.2).
**Decisions for Tim:** none.

## 1. What happens today

### 1.1 Stepper
- `src/calcs/hay-harvested.js:71-74` `stepHayHarvestedSeason(season, delta, farmSettings)`: Previous resolves the day before `season.start`; Next resolves the day after `season.end`.
- `src/calcs/budget-period.js:32-40` `periodContaining`: a date in the gap after a season still resolves to the season that just ended. So Next returns the same season.
- #861 added a fallback at `hay-harvested.js:156-161` only for counting outside-season rows: if the step does not move, use the viewed season's start plus one year (`oneYearLater`, `:50-56`).
- A farm has one annual season definition (`src/calcs/farm-season.js`). With no setting it is Jan 1 – Dec 31. Seasons that cross New Year are supported. A Feb 29 start or end becomes Feb 28 in a non-leap year.

### 1.2 Reproduction on `031d05af`
Farm season **Apr 15 → Nov 15**. Today **2026-12-30**, in the gap.

| Action on Hay harvested (`#/reports/hayHarvested`) | Shown season | Next button |
|---|---|---|
| Open | 2026-04-15 – 2026-11-15 | disabled |
| ‹ Previous season | 2025-04-15 – 2025-11-15 | enabled (wrongly stuck) |
| ‹ Previous season | 2024-04-15 – 2024-11-15 | enabled (wrongly stuck) |
| Next season › (repeated) | 2024-04-15 – 2024-11-15 | enabled |

The same stuck Next happens when today is inside a season (2026-06-15), and for a wrapped season Oct 1 → Apr 30. The pure helper and the rendered UI gave identical results in UTC, America/New_York and Pacific/Kiritimati. Existing `oi-0299-hay-harvested`, `reports-hub-phase1` and `followups-789-f1-oi0360` tests pass: 43/43 in each of those zones. They do not cover this bug.

Calendar-year farm, today 2026-06-15: opens on 2026-01-01 – 2026-12-31 with Next disabled. Previous, Previous reaches 2024; two Next clicks return to 2026, where Next is disabled again.

### 1.3 Every caller
| Caller | Affected? |
|---|---|
| `src/features/reports/hay-harvested-report.js:256,269` Hay harvested | **Yes**, reproduced. |
| `src/features/reports/report-period.js:175-182` shared period bar | **Yes**, reproduced. From 2024-04-15 – 2024-11-15, Next stays on that same season; Previous works. Used by Map data, Location report, DMI by animal, DMI by group, Stored feed inventory, Stored feed trace and Certifier audit packet. |
| `src/calcs/hay-harvested.js:156-161` `computeHayHarvestedByField`, also used by connector tool `hay_harvested_by_field` | Counts are correct for ordinary gap seasons because of the #861 fallback. **Not correct** for a season starting Feb 29, see below. |
| `src/features/reports/fertility-response-report.js` Response tab | **No.** It uses its own `stepResponseSeason` (`src/calcs/fertility-response.js:159-162`), which changes the year by ±1. Verified: 2024-04-15 → 2025-04-15. |

**Feb 29 start.** Farm season **Feb 29 → Nov 15**. Viewed season 2027-02-28 – 2027-11-15. The #861 fallback adds one year to 2027-02-28, giving **2028-02-28**, which is still before the next season starts on **2028-02-29**. Reusing that fallback for Next would therefore still leave the button stuck. It also loses the outside-season count: with harvests on 2027-11-15, 2027-11-16, 2028-02-27, 2028-02-28 and 2028-02-29, the 2027 season reports `outsideSeasonRows` **0**. The correct count is **3** (Nov 16, Feb 27, Feb 28).

### 1.4 Newest season today
- Hay harvested (`hay-harvested-report.js:222-223,262-276`) disables Next when the viewed season is the season resolved from the farm's today, and ignores clicks on it. Previous is never disabled. There is no oldest-season limit.
- The disabled button differs visually only by opacity (`.btn:disabled`, `src/styles/03-auth-buttons-forms.css:137-140`). It is natively disabled for assistive technology, but during a gap there is no visible text saying it is the latest season; `(in progress)` appears only before the season ends.
- The shared period bar never disables Next or Previous. On a calendar-year farm, Next from 2026 goes to 2027 (future seasons are allowed there).

## 2. Rulings

1. **Fix the shared helper** `stepHayHarvestedSeason` in `src/calcs/hay-harvested.js`. Every caller then gets the same behavior. Do not add separate UI steppers.
2. **Next** goes to the first defined farm season whose start is after the viewed season's start. That is the season defined for the following year, using the farm's configured start month and day in that year. It never returns the same season and never skips a season.
3. **Previous** goes to the defined season immediately before the viewed one. Existing Previous behavior is already correct; keep it.
4. **Gap dates:** opening a report on a date between seasons still shows the season before the gap. Do not change `hayHarvestedSeason`, `periodContaining` or farm season settings.
5. **Newest season on Hay harvested:** keep Next disabled on the season resolved from the farm's today, for both calendar-year and gap farms, including when today is in the gap after that season. On any earlier season Next is enabled. Previous stays enabled. When Next returns to the newest season, reset the visit-only selection to null as today.
6. **Shared period bar:** keep its existing controls enabled, including forward steps into future seasons, as on calendar-year farms. Keep its existing starting point: the season resolved from the displayed range's start, or from today when the range is All or empty. A custom range still snaps to the adjacent full farm season. Saved links and writes to the URL stay as they are.
7. **Calendar-year and contiguous farms** show the same seasons and totals as today.
8. **Leap days:** construct the next start from the farm's **configured** start month and day in the next year. Do not reuse `oneYearLater(season.start)` as the definition.
9. **Outside-season counts** use the same corrected Next. This applies the existing #861 rule (count dated rows after the viewed season's end and before the next season starts) to the Feb 29 case too. Season totals and row membership do not change.
10. **Accessible newest-season state:** when Next is disabled on Hay harvested, show a separate visible text line directly under the season stepper: **"Latest season: Next season is not available yet."** New string `reports.hayLatestSeason` in `src/i18n/locales/en.json`; element `data-testid="reports-hay-latest-season"`. Link it to the Next button with `aria-describedby`. Remove the line on earlier seasons. Keep the button's label "Next season ›" and its native `disabled` attribute. Keep both buttons together in their current order. Leave the existing season line text unchanged. No colour-only status.
11. Keep one PR. No migration. No connector contract change.

## 3. Exact changes and files

### 3.1 `src/calcs/hay-harvested.js`
- `stepHayHarvestedSeason`, `delta < 0`: unchanged, `hayHarvestedSeason(addDays(season.start, -1), farmSettings)`.
- `stepHayHarvestedSeason`, forward: take `year = Number(season.start.slice(0, 4)) + 1`; take `startMonth` and `startDay` from `resolveFarmSeason(farmSettings)`; build that date in `year`, using day 28 only when the configured day is Feb 29 and `year` is not a leap year; return `hayHarvestedSeason(thatDate, farmSettings)`. Pure date-string arithmetic, consistent with the existing helpers. Return `{ start, end }` only.
- This also preserves the existing result for the unusual overlapping definition Feb 29 → Feb 28: from 2024-02-29 – 2025-02-28, Next already goes to 2025-02-28 – 2026-02-28. Do not try to resolve that pre-existing overlap differently.

### 3.2 Outside-season count in the same file
- Replace `:156-161` with `nextStart = stepHayHarvestedSeason({ start, end }, 1, farmSettings).start`. Remove `oneYearLater` if nothing else uses it, and update the comment.
- Keep the counting condition `date > end && date < nextStart`, the `locationId` filter, undated rows and CSV unchanged.
- Connector files stay untouched. The connector shares the helper only through `computeHayHarvestedByField`. The only connector value that changes is the correction in §1.3 (and the matching `harvest_outside_season` flag) for farms whose season starts on Feb 29, for the season before a leap-year start. No field, tool or argument changes. **Keep `TOOL_VERSION = '16'`**, as #861 kept it for the additive change to this same field. Name this small value correction in the PR body.

### 3.3 Files likely touched
| File | Change |
|---|---|
| `src/calcs/hay-harvested.js` | Shared stepper and outside-season boundary (§3.1–3.2). |
| `src/features/reports/hay-harvested-report.js` | Text line for the disabled newest season (§2.10). Stepping calls stay as they are. |
| `src/i18n/locales/en.json` | `reports.hayLatestSeason`. |
| `tests/unit/hay-harvested-gap-season-stepper.test.js` (new) | Stepper, Hay harvested UI and shared period bar tests. |
| `tests/unit/oi-0299-hay-harvested.test.js` | Connector parity test (§4.2), reusing its fake DB. |
| `tests/unit/followups-789-f1-oi0360.test.js` | Fix line 56 (§4.3). |
| `tests/e2e/hay-harvested-gap-season-stepper.spec.js` (or the existing capture setup) | Playwright evidence. |
| `src/data/release-notes.js`, `tests/unit/mobile-header-pwa-pr-a.test.js`, `tests/unit/oi-0352-app-updates-whats-new.test.js` | Optional What's new line and its pins, if added (§5). |
| Docs in §5 | Bundled docs. |

`src/features/reports/report-period.js`, the seven reports that mount it, and the Response tab need no edits.

## 4. Acceptance tests

### 4.1 Season stepping
Use fixed dates and fake timers. Set the farm time zone explicitly. No real personal emails; use `@example.com` if an email is needed.

1. **Helper, gap season** Apr 15 → Nov 15:
   - 2024-04-15 – 2024-11-15 → Next → 2025-04-15 – 2025-11-15 → Next → 2026-04-15 – 2026-11-15.
   - Previous from each returns the season before it. Previous then Next, and Next then Previous, round-trip.
   - 2026-11-16, 2026-12-30 and 2027-04-14 resolve to 2026-04-15 – 2026-11-15; 2027-04-15 resolves to 2027-04-15 – 2027-11-15.
2. **Wrapped season** Oct 1 → Apr 30: 2024-10-01 – 2025-04-30 → Next → 2025-10-01 – 2026-04-30. 2026-08-01 resolves to 2025-10-01 – 2026-04-30.
3. **Leap days**, Feb 29 → Nov 15:
   - 2027-02-28 – 2027-11-15 → Next → **2028-02-29** – 2028-11-15 → Next → 2029-02-28 – 2029-11-15.
   - Previous from 2029-02-28 → 2028-02-29 → 2027-02-28.
   - With the five harvest dates in §1.3, the 2027 season has `outsideSeasonRows` 3 and `harvest_outside_season`; the 2028 season has 0 and contains 2028-02-29. Nov 15, 2027 stays in the 2027 season.
   - Mar 1 → Feb 28 (a one-day gap only on 2024-02-29): 2023-03-01 → Next → 2024-03-01.
   - Feb 29 → Feb 28 overlap: 2024-02-29 → Next → 2025-02-28, as today.
4. **Unchanged farms:** `farmSettings` null and explicit calendar year: 2024 → 2025 → 2026 and back. Contiguous Oct 1 → Sep 30: 2025-10-01 – 2026-09-30 → 2026-10-01 – 2027-09-30 and back. Attach these assertions inside a gap-season test, or list them as preservation checks (§4.4).
5. **Hay harvested UI**, Apr 15 → Nov 15, for today **2026-06-15** and today **2026-12-30**:
   - Opens on 2026-04-15 – 2026-11-15; Next is disabled; the latest-season text is shown.
   - Click Previous twice: 2025, then 2024. Next is enabled on both; the latest-season text is absent.
   - Click Next: 2025, and the 2025 harvest is shown. Click Next: 2026, and the 2026 harvest is shown; Next is disabled again and the text returns. A further click leaves 2026.
   - The same disabled state and text appear on a calendar-year farm at its newest season.
   - At the farm time boundary, use the farm's date: farm America/New_York, instant `2027-04-15T02:00:00Z` is still 2027-04-14 on the farm, so the newest season is still 2026.
6. **Shared period bar**, same gap farm, today 2026-12-30:
   - This season → Previous → Previous shows 2024-04-15 – 2024-11-15. Next shows 2025-04-15 – 2025-11-15, Next shows 2026, Next shows **2027-04-15 – 2027-11-15**; Next remains enabled.
   - The URL `start` and `end` match each displayed season.
   - With `allowAll`, Next from All goes to 2027. A custom range starting 2025-12-01 (in the gap after 2025) → Next goes to 2026-04-15 – 2026-11-15.

### 4.2 #861 follow-up (a): connector count parity
In `tests/unit/oi-0299-hay-harvested.test.js`, reuse `makeFakeDb` and call the real tool through `runToolCall` with `hay_harvested_by_field`, as at `:395-406`. Feed the tool and `computeHayHarvestedByField` the same fixture, with UUID location ids.

- Gap farm Apr 15 → Nov 15, today / `as_of` 2027-06-01. Rows: 2026-11-15 in season (North); 2026-11-16 gap (North); 2027-04-14 gap (South); 2027-03-01 gap (North); 2027-04-15 next season (North); one undated row.
- Assert the tool call is not an error, and for each case assert `toolOut.envelope.result.outside_season_rows` **equals** the helper's `outsideSeasonRows` **and** the literal expected number:
  - `season_on` 2026-06-01 → **3**; 2027-01-10 (gap) → **3**; 2027-06-01 → **0**.
  - `season_on` 2026-06-01, `location_id` North → **2**; South → **1**.
- Add a wrapped-season case (Oct 1 → Apr 30, row on 2026-07-01, viewed 2026-08-01 → **1**) and a calendar-year case (→ **0**).
- Add the Feb 29 case from §1.3 (2027 → **3**).
- Check `harvest_outside_season` in the tool's `unknown` when the count is above 0, and that `undated_rows` still matches. Do not mock either the tool or the shared helper.

### 4.3 #861 follow-up (b): always-passing assertion
`tests/unit/followups-789-f1-oi0360.test.js:56` is `expect(unknown.storageStart.n).toBe(known.storageStart.n === 0 ? 0 : 0);`. Line 57 already checks that the unknown batch books no nutrients. Replace line 56 with a meaningful check on the **known** control, which is otherwise unchecked:
`expect(known.storageStart).toEqual({ n: 85, p: 12.75, k: 85 });`
Verified on `031d05af`: known storage start is 85 / 12.75 / 85, `skipped` 0, `partial` false; unknown is 0 / 0 / 0, `skipped` 2, `partial` true. Add `expect(known.skipped).toBe(0);`, `expect(known.partial).toBe(false);` and `expect(unknown.skipped).toBe(2);`. Keep line 57. Do not change `farm-nutrient-balance.js`.

### 4.4 Fail on base, zones and gates
- Copy the new stepping tests onto base `031d05af` in a disposable tree and record the result. Every new test for the stepping fix must **fail on base** and pass on the branch.
- **Exceptions, which are not to be forced into false failures:** the connector parity test checks behavior mostly shipped in #861, and the corrected line 56 checks a DM fix also shipped in #861. Both can pass on `031d05af` apart from the Feb 29 case. In a disposable copy, remove or change the connector's `outside_season_rows` and show the parity test fails; change the known fixture's N and show the corrected nutrient assertion fails. Report these separately. Preservation-only calendar checks may be grouped into a gap test or listed as preservation checks.
- Run the new and related tests in **UTC, America/New_York and Pacific/Kiritimati**: the new test file, `oi-0299-hay-harvested`, `followups-789-f1-oi0360`, `reports-hub-phase1`, `reports-hub-phase2`, `reports-hub-cert-phase1`, `certifier-audit-packet`, plus any test pinning the edited strings or release notes. Use `scripts/run-vitest.mjs`.
- Before review: lint, build, calc index check, full suite in UTC and America/New_York, and every `tests/sql` runner listed in `.github/workflows/deploy.yml` (15, PGlite 0.5.15, AGENTS.md item 8). Do not skip or pin tests to a zone.

### 4.5 Playwright
- Hay harvested tab, gap farm Apr 15 → Nov 15, with a distinct harvest in 2024, 2025 and 2026 and one gap harvest on 2025-12-01.
- **Desktop 1280×800 and phone 375×812, light and dark** (four combinations). The #861 capture setup `/workspace/gtho-evidence/followups-789/capture-hay.mjs` can be adapted.
- With today in the gap (2026-12-30): open → Previous → Previous → Next → Next. Assert the displayed season and harvest at each step. At 2025, check the 2025 gap-harvest note is shown.
- On the newest season assert Next is disabled and the text "Latest season: Next season is not available yet." is visible. On earlier seasons assert Next is enabled and that text is absent.
- Also check one calendar-year farm returns to the current year and disables Next.
- Include at least one pass on another report using the shared period bar (for example Location report): Previous, then Next returns to the starting season.
- Check both buttons and the text are reachable, wrap cleanly and cause no horizontal overflow at 375 px.
- Save screenshots and traces for all four combinations and link them in the PR, including a past season and the newest season.

## 5. Docs (bundled in the same PR)

- **`OPEN_ITEMS.md`:** add and close one item, **OI-0364** (check the next free number on `main` when branching; use that if taken): "Next season does not move forward on farms with gaps between seasons", found in #861 review `#5329`, present before #861. Add the summary-table row after OI-0363 and a section after the OI-0363 section. Mark it **CLOSED — fixed in this PR, awaiting merge**, with the date, and describe the fix: shared stepper, Hay harvested and the seven shared period-bar reports, Feb 29 count, and the two #861 test follow-ups. Do not leave it marked open.
- **`PROJECT_CHANGELOG.md`:** new row at the top of the table.
- **`PROJECT_STATUS.md`:** prepend a dated entry to **Last updated**, with the brief path and the edge-function note from §6.
- **`V2_CALCULATION_SPEC.md`: no change.** FOR-9 (`:524-529`) already says a harvest in the gap is counted on the season just before the gap. This PR makes navigation and the Feb 29 count follow that rule; season membership and totals stay the same.
- **Optional What's new:** `src/data/release-notes.js`: "On farms with gaps between seasons, Next season now moves to the next season in Reports." If added, update the release-note pins as #861 did.
- This brief lands at `session_briefs/HAY_HARVESTED_GAP_SEASON_STEPPER_2026-12-30.md`.
- PR body:
  `## Docs`
  `Docs: session_briefs/HAY_HARVESTED_GAP_SEASON_STEPPER_2026-12-30.md (bundled OPEN_ITEMS.md OI-0364; PROJECT_CHANGELOG.md; PROJECT_STATUS.md)`
  Correct the OI number if a different one was used.

## 6. Edge functions and release

Static import scan from each `supabase/functions/*` entry at `031d05af`:

| Function | Bundles changed files? |
|---|---|
| `gtho-mcp` | **Yes**: `src/calcs/hay-harvested.js` |
| `gtho-onboarding` | **Yes**: `src/calcs/hay-harvested.js` |
| `gtho-assistant`, `gtho-assistant-apply`, `gtho-assistant-audio`, `gtho-assistant-transcribe` | No |
| `gtho-connector-connections`, `gtho-connector-provision`, `gtho-signup-alert` | No |

The changes to `src/features/reports/hay-harvested-report.js` and any release notes are client-only. The four `gtho-assistant*` functions also import `src/i18n/i18n.js`, which can dynamically load `en.json`. The only locale change is one new string used by the Hay harvested tab, so those four functions need no redeploy.

- **Merge needs no Tim card** after Design's pinned PASS, as with #861.
- The navigation fix goes live with Pages. Farm Assistant and the in-app assistant have no season buttons.
- **Redeploy after merge:** `gtho-mcp` and `gtho-onboarding`, on a Tim card, so the connector reports the corrected Feb 29 outside-season count and both bundles match main. It does not block merging or the web release. If the pending #861 redeploy happens after this PR merges and is deployed from a commit containing both, that same deploy covers this change. Otherwise send a separate card for these two functions only. Keep the existing JWT settings: `gtho-mcp` `--no-verify-jwt`, `gtho-onboarding` verify_jwt true.
- No schema release, migration, data write or driver publish.

## 7. Out of scope

- The Response tab and other independent date controls.
- Changing which season a gap date shows, season definitions, or the pre-existing one-day overlap of Feb 29 → Feb 28 seasons.
- Parked items remain parked.

Rollback: revert the single PR. No data changes.

## Open product questions

None.
