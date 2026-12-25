# herd_intake event-scope field wiring fix

**Status:** LOCKED / Ready for Build (HOLD until POLISH_BATCH_792_789_805 and HERD_INTAKE_CPU_PERF merge). Locked by GTHO Design, Dec 25, 2026. Not yet handed to Build.
**Branch:** `fix/herd-intake-field-wiring`, cut from the `main` tip **after both** `POLISH_BATCH_792_789_805` (`fix/polish-792-789-805`) and `HERD_INTAKE_CPU_PERF` (`fix/herd-intake-cpu-perf`) have merged. Do not start before both merges.
**Baseline checked:** canonical `main` `a425da4a24b0a97b63d6b1951bc1a650ac875d7c`. Line numbers below are on `a425da4a`. `POLISH_BATCH_792_789_805` §3b removes the dead `checkedAt: latestCheck.checkedAt` property on `herd-intake.js:324` (same line, so later line numbers should not move; match by code if they do).
**Deploy:** no deploy by Build. One bundled `gtho-mcp` redeploy card goes to Tim only after all 3 PRs have merged, so Tim approves one deploy.
**Scope of change:** `src/features/connector/server/herd-intake.js` and tests only. Do not change the shared calcs (`event-feed-days.js`, `event-dmi-actual.js`, `f1-close-allocation.js`, `feed-forage.js`). `OI-0221` / `src/features/connector/server/stored-feed-budget.js` excluded.

## Why

Read-only check of event `117f1fb8` on Dec 25, 2026: `herd_intake` returned `started_units: 16` but `feed_days_left.reason: "depleted"` with `days: null`, while `event_feed_outlook` on the same event returned `reason: "ok"`, `days: 5.52`, demand `494.71 kg/day`. The event has 2 deliveries (16 bales), no feed checks, and a `no_pasture` window. Cause: `herd-intake.js` calls shared calcs with argument names those calcs do not read, and reads result fields those calcs do not return. The bugs date from the first `herd_intake` commit (`9ea29bab`, Dec 23, 2026).

## Verified mismatches (all in event scope unless noted)

### 1. `projectEventFeedDays` input (`herd-intake.js:246-264`)
- `:250-252` pass `entries: evEntries`, `checks: evChecks`, `items: evCheckItems`.
- `projectEventFeedDays({ dmi8Fn, for4Fn, ctx, today })` (`src/calcs/event-feed-days.js:37`) passes `ctx.feedEntries`, `ctx.feedChecks`, `ctx.feedCheckItems` to DMI-8 (`:63-65`) and `ctx.feedEntries` / `ctx.feedCheckItems` to `hasInvalidFeedConversion` (`:50`). With the wrong names DMI-8 sees no stored feed, so remaining stored DM is 0 and the reason is `"depleted"`.
- `event_feed_outlook` calls the same function with `buildEventOutlookContext` (`src/features/connector/server/named-reads.js:581-632`, call at `:678`). That context has: `event` (dateIn decorated), `groupWindows`, `memberships`, `animals`, `animalWeightRecords`, `calvingRecords`, `animalLactationPeriods`, `feedEntries`, `feedChecks`, `feedCheckItems`, `batches`, `feedTypes`, `paddockWindows`, `observations` (only `type === 'open' && source === 'event'`), `forageTypes` (**keyed by location id**: `{ dmKgPerCmPerHa, minResidualHeightCm, utilizationPct }`), `locations` (**keyed by id, with `areaHa: loc.areaHectares ?? loc.areaHa`**, plus `forageTypeId`, `name`, `type`), `animalClasses`.
- `herd-intake.js` also differs from that context in three more ways, which break grazing events:
  - it does not load `paddockObservations` at all (row list `:88-100`);
  - it does not pass `forageTypes`;
  - it passes `locations: locationsById` (`:261`), whose records carry `areaHectares`, not `areaHa`. `aggregateOpenPaddockForage` reads `loc.areaHa` (`src/calcs/feed-forage.js:70`), so standing pasture DM is 0.
  - Scratch proof: an open grazing event with a pre-graze observation returns `feed_days_left.reason: "no_pasture_data"` from `herd_intake` while `event_feed_outlook` returns a visible projection.
- `dmi8Fn` / `for4Fn` / `today: facts.asOf` (`:247`) are passed correctly.
- `groups` (`:262`) is not read by `projectEventFeedDays`; harmless, may stay.

**Fix 1:** rename to `feedEntries`, `feedChecks`, `feedCheckItems`. Load `paddockObservations` with the other rows. Pass `observations: paddockObservations.filter((o) => o.type === 'open' && o.source === 'event')`, `forageTypes` built exactly as `buildEventOutlookContext` builds it (keyed by location id), and `locations` as `{ [id]: { ...loc, areaHa: loc.areaHectares ?? loc.areaHa } }`. Keep `batches: batchesById`, `feedTypes: feedTypesById`, `animalClasses: classesById` (full records; the calcs read the same fields). Do not change the `locations` object used by other calls (`allocatedIntake` metricCtx, `computeEventDmiActual`, plausibility); build a separate outlook-shaped map.

### 2. `feed_days_left` output (`herd-intake.js:379-383`)
- `:380` and `:382` read `feedDays.daysLeft`. `projectEventFeedDays` returns `days` (`event-feed-days.js:33-35`, `:116-125`), never `daysLeft`. So `days` and `display` are always null.
- `reason` (`:381`) is read correctly.
- `event_feed_outlook` uses `days: p.days` and `label: formatFeedRemainingLabel(p.days)` (`named-reads.js:693-697`). `formatFeedRemainingLabel(days)` (`event-feed-days.js:129-132`) is the right helper.

**Fix 2:** read `feedDays.days` in both places. Keep the shape `{ days, reason, display }` and keep `feed_days_left: null` for closed events (`feedDays` is only computed when `!ev.dateOut`, `:246`). When the projection is hidden (`visible: false`), `days` stays null and `reason` stays the hidden reason, as today.

### 3. `demand_dm` (`herd-intake.js:334, 340, 349-352`)
- `:334` reads `feedDays?.dailyDemandKg`. The projection returns `demandKg` (`event-feed-days.js:121`). `dailyDemandKg` is a DMI-8 field, not a projection field. So `targetPerDay` is always null.
- `:340` calls `dmi3Fn({ groupDmiTargets: [targetPerDay] })` with a bare number. DMI-3 (`src/calcs/feed-forage.js:215-217`) does `groupDmiTargets.reduce((sum, g) => sum + g.groupDmiKgPerDay, 0)`, so a bare number gives `NaN`, which serializes as null.
- Output shape is `{ kg_per_day, display }` (`:349-352`), which is correct.

**Fix 3:** `const targetPerDay = feedDays?.demandKg ?? null;` and `dmi3Fn({ groupDmiTargets: [{ groupDmiKgPerDay: targetPerDay }] })`. Keep the DMI-3 call (it is the declared calc for this field). `demand_dm` stays null for closed events, same as today; do not add a closed-event demand path in this PR.

### 4. `computeEventDmiActual` and `projectMeasuredRunout` (`herd-intake.js:266-282, 335-337, 368-378`)
- `:267-270` pass `events: [evWithStart]`, `entries`, `checks`, `items`. `computeEventDmiActual(ctx, { today })` (`event-dmi-actual.js:64`) reads `ctx.event` (`:65`) and returns `{ show: false, reason: 'no_event' }` when it is missing (`:66`). It reads `ctx.feedEntries`, `ctx.feedChecks`, `ctx.feedCheckItems` (`:69-72`).
- The call also leaves out `groupWindows`, `memberships`, `animals`, `animalWeightRecords`, `animalClasses`, `calvingRecords`, `animalLactationPeriods` (read at `:74`, `:107-112`). Without them the daily need is missing. The documented input shape is at `:52-55`. `{ today: facts.asOf }` (`:275`) is correct. `locations` may be an object keyed by id (`:36-41`), so `locationsById` is fine here.
- Result keys (`:57-62`, `:177-196`): `show`, `kind`, `days`, `hayKgPerDay`, `targetKgPerDay`, `amber`, ... There is no `measuredDays` and no `rateKgPerDay`. So `:369` `actual?.measuredDays ?? 0` is always 0, `:370` and `:375` `actual?.rateKgPerDay` are always null, and `:335` makes `variance` always null. (`target_dm_kg_per_day` comes from `targetPerDay`, fixed by Fix 3.)
- **`projectMeasuredRunout` (`:277-282`) is also miswired.** `projectMeasuredRunout(actual, ctx, { now })` (`event-dmi-actual.js:223`) needs `actual.show` (`:224`), `ctx.event.id` (`:231`), `ctx.feedChecks`, `ctx.feedCheckItems`, `ctx.feedEntries` (`:233-249`). The call passes `entries` / `checks` / `items` and no `event`. The guard `actual?.measuredDays > 0` (`:277`) is never true. The result (`:268-275`) is `{ show, runOutAt: Date, alreadyPast, hayKgPerDay, targetKgPerDay, overPct }`, or `{ show: false, reason }`. There is no `daysLeft`, so `:373` `runout?.daysLeft ?? null` is always null. The app shows this projection as a date (`src/features/events/measured-runout-line.js:21-29`), only for stored-only events more than 10 % off target (`kind === 'stored'` and `amber`).

**Fix 4:**
- Call `computeEventDmiActual({ event: evWithStart, feedEntries: evEntries, feedChecks: evChecks, feedCheckItems: evCheckItems, paddockWindows: evPws, groupWindows: evGws, memberships, animals, animalWeightRecords, animalClasses: classesById, calvingRecords, animalLactationPeriods: lactation.rows, locations: locationsById, batches: batchesById, feedTypes: feedTypesById }, { today: facts.asOf })`.
- `measured_days`: `actual?.show ? actual.days : 0`.
- `actual_dm_kg_per_day` and `display.actual_per_day`: `actual?.show ? actual.hayKgPerDay : null`.
- `variance`: when `actual?.show && actual.hayKgPerDay != null && targetPerDay != null && targetPerDay > 0`, `dmi6Fn({ actualConsumedKg: actual.hayKgPerDay, expectedDmiKg: targetPerDay })`; else null. Keep `target_dm_kg_per_day: targetPerDay`.
- Run-out: `const runout = actual?.show ? projectMeasuredRunout(actual, { event: evWithStart, feedEntries: evEntries, feedChecks: evChecks, feedCheckItems: evCheckItems, batches: batchesById, feedTypes: feedTypesById }, { now: ctx.now() }) : null;`
- `measured_runout_days`: `null` when `!runout?.show`; `0` when `runout.alreadyPast`; otherwise `presenceDaysBetween(ctx.now(), runout.runOutAt.getTime())` (`src/calcs/primitives/time.js:387`, farm-local presence days, the same day measure the run-out walk uses), rounded to 2 decimals (`Math.round(x * 100) / 100`). This runs inside the existing `withZone(facts.tz, ...)`, so the farm zone applies. Pass `ctx.now()` so `alreadyPast` and the day count use one clock, the same live clock the app line uses.

### 5. `stocking_efficiency` (`herd-intake.js:341-343, 386`)
- Reads `feedDays?.actualAuds` / `feedDays?.estimatedAuds`, which `projectEventFeedDays` never returns, so it is always null.
- No event-level source exists. FOR-5 (`feed-forage.js:455-477`) is `actualAuds / estimatedAuds × 100`. Estimated AUDs is FOR-2 (available DM / DM per AUD) for a paddock (`named-reads.js:478`). Nothing computes actual or estimated AUDs for an event. Paddock scope reports `{ actual_auds, partial }` from location metrics (`:176-179`), not a FOR-5 ratio.

**Decision (settled):** keep event-scope `stocking_efficiency: null`. Remove the dead `feedDays.actualAuds` / `estimatedAuds` read and the `for5Fn` lookup (`:124`) if nothing else uses it. When scope is `"event"`, add `'event-stocking-efficiency-unavailable'` once to the `unknown` list, so the null is stated rather than silent (`finish` de-duplicates `unknown`, `named-reads.js:305, 312`). Do not invent an event-level AUD calculation. Do not change paddock-scope `stocking_efficiency`. Do not change `CALC_IDS.herd_intake`.

### 6. Sibling mismatches found nearby
- **`split_pct.stored_pct` is always null, in all three scopes** (`:49` in `intakeFields`, used by event and group; `:174` in paddock scope). DMI-4 returns `{ pastureDmiKg, storedDmiKg, pasturePct }` (`feed-forage.js:248-252`); there is no `storedPct`. The app computes stored share as `100 - pasturePct` (`src/features/dashboard/index.js:1249`). **Fix:** `stored_pct: split.pasturePct == null ? null : 100 - split.pasturePct` in both places. `pasture_pct` is correct.
- **`stored_dm_fed.f1_span_count` is always 0** (`:364`). `:310-316` calls `f1HaySpans({ event: evWithStart, entries, checks, items, ... })`, but `f1HaySpans` reads `eventId`, `openDate`, `openTime`, `feedEntries`, `feedChecks`, `feedCheckItems`, `batches`, `feedTypes`, `dateOut`, `closeTime` (`f1-close-allocation.js:81-92`). With no `eventId`, no rows match (`:95-96`) and `eventSpans` is empty. Scratch proof with correct args: events with checks gave 2 and 1 spans where the connector gave 0. **Fix:** `f1HaySpans({ eventId: ev.id, openDate: dateIn, openTime: deriveEventStartTime(ev.id, dateIn, { paddockWindows: evPws, groupWindows: evGws }), feedEntries: evEntries, feedChecks: evChecks, feedCheckItems: evCheckItems, batches: batchesById, feedTypes: feedTypesById, dateOut: ev.dateOut ?? null })`, matching `event-dmi-actual.js:84-93`. Import `deriveEventStartTime` from `location-metrics.js` (already exported; `herd-intake.js:9` imports `deriveEventStartDate` from there). If `dateIn` is null, pass it through; the calc returns no spans.
- `pasture_dm_eaten` and `stored_dm_fed` kg values come from `allocatedIntake` and are correct (existing parity tests cover them).
- `started_units` and `plausibility` use `entries` / `checks` / `items`, which is correct for `replayFeedPools` and `feedCheckPlausibility`. Do not rename those.
- `farm_pasture_dm_eaten` (`:391-418`) passes `entries` / `checks` / `items` to `computeFeedRunRate`, which is that function's contract. Correct.

### Group and paddock scopes
- Group scope (`:185-221`): `demand_dm` from `groupDayDmi` is correct (fixture: 500 kg/day for 40 head × 500 kg × 2.5 %). Intake from `allocatedIntake` is correct. Only `split_pct.stored_pct` is wrong (Fix 6).
- Paddock scope (`:135-183`): uses location metrics; only `split_pct.stored_pct` is wrong (Fix 6). Paddock `stocking_efficiency` unchanged.

## Scratch verification (Design, synthetic fixtures only, no prod reads)

Scratch copy of `a425da4a` in `/workspace/gd156/`. Fixture modelled on `117f1fb8`: open event from 2026-12-18, `no_pasture: true` window, 40 head × 500 kg at 2.5 %, 2 hay deliveries totalling 16 bales (272.16 kg, 90 % DM), no checks, `as_of` 2026-12-25.

| case | baseline `herd_intake` | after fixes 1–4 | `event_feed_outlook` |
|---|---|---|---|
| 16 bales, no checks | `feed_days_left` days null, reason `depleted`; `demand_dm` null; started_units 16 | days 1.84, reason `ok`, label `Est. feed remaining: ~1.84 days`; `demand_dm` 500 kg/day | days 1.84, `ok`, demand 500 |
| + 2 checks (Dec 22, Dec 24) | measured_days 0 | days 1.92 `ok`; measured_days 1.625; actual 1,224.72 kg/day; variance computed; run-out shows (amber, stored) | days 1.92 `ok` |
| + 1 check, 3 bales left | measured_days 0 | days 0 `depleted`; measured_days 5.5; run-out `within_band` → null | days 0 `depleted` |
| grazing, pre-graze observation | reason `no_pasture_data` | reason `depleted`, days 0 (after adding observations, forageTypes, areaHa) | `depleted`, days 0 |

(The fixture's demand is 500 kg/day, so its days differ from the prod event's 5.52; the parity check is against `event_feed_outlook` on the same fixture.)

Existing tests: `tests/unit/connector` passed 34 files / 452 tests in `TZ=UTC`, `TZ=America/New_York` and `TZ=Pacific/Honolulu`, both on baseline and with the fixes. **No existing assertion encodes the old broken null / 0 / `depleted` outputs.** Test files that call `herd_intake`:
- `tests/unit/connector/herd-intake-plausibility.test.js`
- `tests/unit/connector/herd-intake-started-units.test.js`
- `tests/unit/connector/oi-0297-pr1-npk-feed.test.js`
- `tests/unit/connector/oi-0297-pr1-review-fixes.test.js`
- `tests/unit/connector/named-reads.test.js` and `tests/unit/connector/gtho-mcp.test.js` (tool lists only)

## Acceptance criteria

1. New unit test file `tests/unit/connector/herd-intake-field-wiring.test.js`, through `runToolCall` with the fake DB:
   - `117f1fb8` mirror: open event, `no_pasture: true`, 2 deliveries totalling 16 bales, no checks. `feed_days_left.reason === "ok"`, `feed_days_left.days` equals `event_feed_outlook` `days` for the same event, `feed_days_left.display` equals the outlook label, `demand_dm.kg_per_day` equals outlook `demand_kg_per_day`, `started_units === 16`.
   - Same event with feed checks: `actual_vs_target.measured_days > 0`, `actual_dm_kg_per_day` equals a direct `computeEventDmiActual` call with the correct context, and `variance` is not null.
   - A stored-only event with checks more than 10 % off target: `measured_runout_days` is a number ≥ 0 and matches the rule in Fix 4 computed from a direct `projectMeasuredRunout` call with a fixed `now`. A within-band event: `measured_runout_days === null`.
   - Open grazing event with a pre-graze observation: `feed_days_left` matches `event_feed_outlook` (days and reason).
   - `split_pct.stored_pct` equals `100 - pasture_pct` in event, group and paddock scopes.
   - `stored_dm_fed.f1_span_count` equals `f1HaySpans(...).eventSpans.length` from a direct call with the correct args, and is > 0 for an event with checks.
   - Event scope: `stocking_efficiency === null` and `unknown` contains `'event-stocking-efficiency-unavailable'`. Paddock `stocking_efficiency` unchanged.
   - Closed event: `feed_days_left === null` and `demand_dm.kg_per_day === null`, as today.
2. All existing tests pass unchanged in `TZ=UTC`, `TZ=America/New_York` and `TZ=Pacific/Honolulu`. Run the new tests in all three zones too. Full box suite via `/workspace/gtho-test/run-pr.sh`.
3. Only `src/features/connector/server/herd-intake.js` changes in `src/`, plus tests.
4. No schema, migration, SQL or prod data change. No `RELEASED_SCHEMA_VERSION` (75), `HELD_SCHEMA_VERSIONS` ([]) or `TOOL_VERSION` ('16') change. No deploy by Build.
5. `OI-0221` / `stored-feed-budget.js` excluded.
6. PR body carries the `## Docs` block below.

## Open questions

None.

## Docs

Build copies this locked brief verbatim to `session_briefs/HERD_INTAKE_FIELD_WIRING_FIX_2026-12-25.md` and adds a `PROJECT_CHANGELOG.md` row at the top for this PR.

```
## Docs
Docs: Design brief session_briefs/HERD_INTAKE_FIELD_WIRING_FIX_2026-12-25.md (herd_intake event scope: projectEventFeedDays feed/observation/forage/location context, feed_days_left.days, demand_dm via demandKg and DMI-3 object input, computeEventDmiActual and projectMeasuredRunout inputs and result fields, measured_runout_days from runOutAt, event stocking_efficiency stays null with unknown reason, split_pct.stored_pct, stored_dm_fed.f1_span_count). No SQL, no migration; RELEASED_SCHEMA_VERSION stays 75. Reaches Farm Assistant only on the later single bundled gtho-mcp redeploy after all 3 queued PRs merge.
```
