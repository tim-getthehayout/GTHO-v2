# herd_intake CPU perf: unwindowed full-season HTTP 546

**Status:** LOCKED / Ready for Build (HOLD until POLISH_BATCH_792_789_805 merges; one active branch per stream). Locked by GTHO Design, Dec 25, 2026. Not yet handed to Build.
**Branch:** `fix/herd-intake-cpu-perf`, cut from the `main` tip **after** `POLISH_BATCH_792_789_805` (`fix/polish-792-789-805`) has merged. Do not start before that merge.
**Baseline checked:** canonical `main` `a425da4a24b0a97b63d6b1951bc1a650ac875d7c`. `POLISH_BATCH_792_789_805` does not touch `location-metrics.js`, `allocated-intake.js`, `lactation.js` or `primitives/time.js`, so the line numbers below still hold after it merges. If a line has moved, match by function name.
**Deploy:** no deploy by Build. One bundled `gtho-mcp` redeploy card goes to Tim only after all 3 PRs have merged (`POLISH_BATCH_792_789_805`, this PR, and `fix/herd-intake-field-wiring`), so Tim approves one deploy.
**Investigation:** read-only. No prod writes, no redeploys.

## Problem

On Dec 25, 2026, two unwindowed `herd_intake` calls (`args: {}`, so default `scope: "event"` and the farm season 2026-01-01..2026-12-31) on live `gtho-mcp` v34 died with HTTP 546 `WORKER_RESOURCE_LIMIT` / `CPU Time exceeded`.

- `connector_calls` `51787b90-952e-4f4a-93b6-79f346506ced`, created 9:58:01 AM ET: still `status: "started"`, `finished_at` null.
- `connector_calls` `458fe586-909e-4851-982b-ce6d78c73c24`, created 9:58:38 AM ET: still `status: "started"`, `finished_at` null.
- Edge logs: CPU time 2,121 ms and 2,193 ms at shutdown.
- A 1-day window (2026-12-25, 2 open events) succeeded in 603 ms.

**These two stuck rows stay untouched. No cleanup card is needed** (Orchestrator, Dec 25, 2026, 10:10 AM ET). Do not write to prod for them.

## Prod shape (row counts, this operation)

| table | rows |
|---|---|
| events | 77 (all overlap 2026; 2 open, 75 closed) |
| event_feed_entries | 107 |
| event_feed_checks | 125 |
| event_feed_check_items | 161 |
| event_paddock_windows | 176 |
| event_group_windows | 316 |
| animal_group_memberships | 130 |
| animals | 100 |
| animal_weight_records | 115 |
| animal_calving_records | 36 (all `calved_at` are timestamptz) |
| animal_lactation_periods | 0 |
| batches | 10 |
| groups / locations / animal_classes | 13 / 40 / 11 |

## Measured hotspots

Local Node replay of the real prod rows through `runToolCall` (fake DB, read-only checkout of `a425da4a`).

| call | local wall |
|---|---|
| full season, scope event, 77 rows | ~1,300–1,400 ms |
| 1-day window, 2 rows | ~65–140 ms |
| scope group, full season | ~3,600–3,800 ms |
| scope paddock, full season | ~780–810 ms |
| one event by id | ~30–100 ms |

Per-function inclusive time, full season:

| function inside `candidateEvents.map` | calls | inclusive ms | share of ~1,380 ms |
|---|---|---|---|
| `allocatedIntake` (`herd-intake.js:354`) | 77 | 1,276 | ~92% |
| `eventAllocationForMetrics` (under it) | 77 | 1,274 | ~92% |
| `baseEventAllocationForMetrics` | 589 | 769 | ~56% |
| `replayFeedPools` (PR #805 started_units) | 1,065 | 35 | ~2.5% |
| `poolHistory` | 1,661 | 41 | ~3% |
| `feedCheckPlausibility` | 32 | 29 | ~2% |
| `computeFeedRunRate` (once, farm level) | 1 | 15 | ~1% |
| `f1HaySpans` | 712 | 11 | <1% |
| `projectEventFeedDays` | 2 (open events only) | 6 | <1% |
| `computeEventDmiActual` | 77 | 0.7 | ~0% |

CPU profile self time: `wallParts` (`src/calcs/primitives/time.js:183`, `Intl.DateTimeFormat.formatToParts`) ~26%. Inclusive `calendarDateOf` (`src/calcs/lactation.js:28`) ~28%, reached from `computeLactationStatusOn` / `latestCalvingOnOrBefore`. `calendarDateOf` ran 173,803 times; ~97,000–108,000 of those went through `localDateOf` → `wallParts` because `calved_at` is a timestamptz.

The PR #805 `replayFeedPools` addition is not the cause.

### Why allocatedIntake is quadratic-ish

1. **Class-map identity churn (largest).** `eventDayDemandRowsFn` (`src/features/events/rotation-calendar/location-metrics.js:237`; the class object is built at `:251-253`) builds a new `Object.fromEntries` class object on every call when `animalClasses` is an array (the connector passes the array in `metricCtx`). `classesKey` (`src/calcs/primitives/animal-days.js:228-229`) is identity-based for plain objects, so the pass memo never hits: `groupDayMembers` 0 hits / 10,756 misses, but only 2,133 distinct (group window, date) pairs. All 1,200 distinct class-map identities hold the same class ids. Each miss rescans memberships and calls `lactationStatusOn`, which re-converts calving timestamps with Intl.
2. **Fresh `locationsById` per event.** `allocatedIntake` (`src/calcs/allocated-intake.js:18`) builds `new Map(...)` on every call. `baseAllocKey` (`location-metrics.js:307`, key built at `:305-310`) includes `ref(locationsById || locations)`, so base allocations are not shared across the 77 per-event calls: `baseEventAllocationForMetrics` 245 misses for 77 events (589 calls including linked move-day events).
3. **Uncached Intl conversion.** `calendarDateOf` recomputes the farm-local date of the same 36 timestamptz values over and over.

## Required change: A + B + C, zero behavior change

- **C.** In `eventDayDemandRowsFn` (`location-metrics.js:251-253`), when `animalClasses` is an array, reuse one class object per `animalClasses` array identity within the metrics pass (same pattern as `lmClassMap`, `location-metrics.js:691-694`). Same contents, stable identity. Outside a pass, behavior must stay as today (a fresh object is fine outside a pass, because the memo is inactive there).
- **B.** In `allocatedIntake` (`allocated-intake.js:18`), reuse one `locationsById` Map per `metricCtx.locations` array identity (module-level `WeakMap`), instead of a new Map per call. Same contents. If `metricCtx.locations` is not an object (null/undefined), keep today's `new Map([])` behavior.
- **A.** In `calendarDateOf` (`lactation.js:28-38`), cache the result only when `stamp` is a **string** that is not date-only (`/^\d{4}-\d{2}-\d{2}$/`), keyed by `activeZone()` (`src/calcs/primitives/time.js:136`) + the string, in a bounded map (clear it when it passes 5,000 entries). Do not cache `Date` objects, numbers or other non-strings. Cache the returned value including `null`. The zone must be part of the key because `withZone` (`time.js:148`) changes the farm zone per request.

Do not change allocation math, window rules, rounding, or any output field. Do not change `src/features/connector/server/herd-intake.js` behavior. Do not touch `OI-0221` or `src/features/connector/server/stored-feed-budget.js`. No schema, migration, SQL, `RELEASED_SCHEMA_VERSION` (75), `HELD_SCHEMA_VERSIONS` ([]) or `TOOL_VERSION` ('16') change.

### Prototype timings (local, identical output)

| variant | full-season event ms |
|---|---|
| baseline | ~1,310 |
| A only | ~879 |
| B only | ~893 |
| C only | ~557 |
| A+B | ~610–675 |
| B+C | ~496–506 |
| A+B+C | ~410 |

A+B+C also cut scope group from ~3,700 ms to ~300 ms, and a Jun–Aug window from ~425 ms to ~103 ms. Scope paddock stayed ~730–810 ms (not the failing path; no regression allowed).

Parity: full season, 1-day, group, paddock, single-event and summer-window `herd_intake` outputs were byte-identical between baseline and A+B+C under `TZ=UTC`, `TZ=America/New_York` and `TZ=Pacific/Honolulu`.

## Acceptance criteria

1. Unwindowed full-season `herd_intake` (`scope: "event"`, no window) on a fixture with this farm's shape (about 77 events, timestamptz calvings) finishes well under the 2,000 ms edge CPU limit. Local target: **≤ 500 ms** wall for the full-season event call (prototype ~410 ms). Full-season **group** scope also ≤ 500 ms locally (prototype ~300 ms). The 1-day window and paddock scope are no slower than today (allow normal timing noise). Record the before/after timings in the PR.
2. **Zero behavior change:** existing herd_intake, allocation, lactation, location-metrics and connector tests pass unchanged in `TZ=UTC`, `TZ=America/New_York` and `TZ=Pacific/Honolulu`. Add a parity test on a fixture with timestamptz calvings that compares full-season event, group and paddock output (and a 1-day window) across those three zones, or record that three-zone comparison in the PR.
3. **Cache-hit guard:** add a regression test that fails if the `groupDayMembers` pass memo gets no hits on a multi-event season fixture (for example by counting calls to the membership scan, or by a test-only hook), so the class-map identity churn cannot come back silently. Add a unit test that `calendarDateOf` returns the same date for the same timestamptz string under two different `withZone` zones, in both orders, so the zone is proven to be in the cache key.
4. Only these files change in `src/`: `src/features/events/rotation-calendar/location-metrics.js`, `src/calcs/allocated-intake.js`, `src/calcs/lactation.js`. Tests may be added.
5. PR body carries the `## Docs` block below.
6. After merge, the live check (one unwindowed full-season `herd_intake` read, no 546) happens only after the single bundled `gtho-mcp` redeploy that follows all 3 PR merges. Build does not deploy.
7. The two stuck `status: "started"` rows (`51787b90`, `458fe586`) stay as they are. No cleanup card needed.
8. `OI-0221` / `stored-feed-budget.js` excluded.

## Out of scope

The `herd-intake.js` event-scope field-wiring bugs (feed days left, demand, actual vs target, measured run-out, stocking efficiency, stored split, F1 span count) change output. They are fixed in the next brief, `HERD_INTAKE_FIELD_WIRING_FIX_2026-12-25.md`, on branch `fix/herd-intake-field-wiring`, after this PR merges.

## Open questions

None.

## Docs

Build copies this locked brief verbatim to `session_briefs/HERD_INTAKE_CPU_PERF_2026-12-25.md` and adds a `PROJECT_CHANGELOG.md` row at the top for this PR.

```
## Docs
Docs: Design brief session_briefs/HERD_INTAKE_CPU_PERF_2026-12-25.md (herd_intake unwindowed full-season HTTP 546 CPU limit: stable class-map identity in eventDayDemandRowsFn, shared locationsById in allocatedIntake, zone-keyed calendarDateOf cache; zero behavior change). No SQL, no migration; RELEASED_SCHEMA_VERSION stays 75. Reaches Farm Assistant only on the later single bundled gtho-mcp redeploy after all 3 queued PRs merge.
```
