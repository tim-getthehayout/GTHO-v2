# SESSION_BRIEF — First-load loading message on a new device

**Generated:** 2026-12-05
**Source:** GTHO Design session (Tim t2033u, 5:41 PM ET, relayed by Orchestrator)
**Status:** Ready for GTHO Build
**Base:** `origin/main` `43c41fea` (schema 64 live; #647 docs follow-up)
**Issue:** to be filed on this branch (first-load loading message)
**No SQL, no migration, no RLS.** Small enough to ship as its own PR or to batch with the next code PR.

Tim's request, exact words: "We need to have a loading message when the app is first opened on a new device. The dashboard is blank and its confusing until teh data downloads"

## What was decided

- On a new device (empty local cache), do not paint the dashboard or any other screen as if the farm were empty while the first full pull is still running. Show a loading message instead.
- Use one **app-level gate** in `<main>` after the header, not a per-screen empty-state swap. That is the simplest reusable pattern and is the only way to cover every screen that would otherwise show a misleading empty farm ("No groups set up yet", "No active events. Place a group to start grazing.", "0 head · 0 groups · 0 active", Calendar "No pasture locations yet", Animals "No groups yet", Feed "No batches yet", Events "No events yet", Reports empty states).
- OI-0149 paint-first stays for a device that already has a cache or a completed first pull. This increment only covers the first successful full pull on a device. Background refresh after that must not show the gate and must not be blocked.
- No Tim-blocking product question. The app-level gate is locked here.

## Current behavior (as of `43c41fea`)

Boot is in `src/main.js`. After sign-in, `showApp` (lines 263–299) hydrates the store, then:

1. If `needsOnboarding()` is true (`src/features/onboarding/index.js:30–32` — no local `operations` rows), `resolveEmptyStore` shows `renderBootStatus` with `onboarding.checkingOperation` ("Checking your operation…", `en.json`; `main.js:309, 375–389`) and runs the OI-0191 membership gate (`src/features/auth/boot-gate.js`). A confirmed member gets `pullEntitiesStrict(['operations', 'operationMembers'])` (`main.js:327–330`) and then `paintApp`.
2. `paintApp` (`main.js:407–430`) draws the header and routes immediately. The default route is the dashboard (`#/`).
3. The full pull is fire-and-forget after paint: `syncAdapter.flush().then(() => pullAllRemote())` (`main.js:473–474`). That is the OI-0149 rule, still correct once a cache exists.

The confusing blank is step 2. After the strict operations pull, the dashboard paints from an otherwise empty store:

- Default Home view is Locations (`src/features/dashboard/index.js:91–94`). With no events and no groups it shows `dashboard.noActiveEvents`: "No active events. Place a group to start grazing." (`index.js:1038–1040`). Groups view shows `dashboard.noGroupsTitle` / `noGroupsDesc` and a Settings CTA (`index.js:721–728`). The stats row can read `0 head · 0 groups · 0 active` (`index.js:197–202`) or `dashboard.noEventsInPeriod`.
- Other screens do the same if the user navigates during the pull: Animals "No groups yet. Add one to organize your herd." (`src/features/animals/index.js:630–631`); Calendar "No pasture locations yet" plus "+ Add location" (`src/features/events/rotation-calendar/calendar-grid.js:2097–2113`); Events `event.empty` (`src/features/events/index.js:237`); Feed `feed.batchesEmpty` (`src/features/feed/index.js:223–232`).
- The header treats a missing `gtho_last_pulled_at` as stale (`src/ui/header.js:351–357`, `STALE_THRESHOLD_MS` 15 minutes), so the first-load paint can also show "Stale · refresh now" instead of a downloading state.

`pullAllRemote()` (`src/data/pull-remote.js`) walks `SYNC_REGISTRY` (61 entity types as of this tip; released tables only). Concurrent callers share one in-flight promise (OI-0149). Offline at the start returns `{ pulled: 0, errors: 0 }` without stamping `gtho_last_pulled_at`. A finished loop stamps `gtho_last_pulled_at` when `pulled > 0 || errors === 0` (so a partial pull that merged some rows can also stamp). `mergeRemote` writes each table to localStorage as it goes (`src/data/store.js:709–737`); `beginBatch` only defers `notify()`, so a killed tab can leave a partial cache with no last-pulled stamp. `#478` cache-scope wipe (`src/data/cache-scope.js`, `USER_LOCAL_KEYS`) already clears `gtho_last_pulled_at`.

Existing loading UI: boot-status / boot-blocked only cover the membership check, not the full pull. Sync copy lives under `sync.*` in `src/i18n/locales/en.json` ("Refreshing…", "Stale · refresh now", "Refresh failed"). There is no first-load string today.

## What to build / change

### 1. First-load detector (pure function, unit-tested)

Add a small module, preferred path `src/features/auth/first-load.js` (next to `boot-gate.js`). Export something like `decideFirstLoad(input) → 'gate' | 'app'`.

Inputs:

- `lastPulledAt` — `getLastPulledAt()` (`gtho_last_pulled_at`)
- `pullStarted` — `localStorage` flag `gtho_initial_pull_started` (new)
- `pullComplete` — `localStorage` flag `gtho_initial_pull_complete` (new)
- `hasDomainCache` — true when any of these entity collections already has at least one local row: `farms`, `locations`, `animals`, `groups`, `events`, `batches`, `animalClasses`. Do **not** count `operations` or `operationMembers` alone; those can come from the boot-gate strict pull.

Rules (first match wins):

1. `lastPulledAt` is set **or** `pullComplete` is set → `'app'` (normal open, no flash).
2. `pullStarted` is set and `pullComplete` is not → `'gate'` (resume after a mid-pull close or a failed first pull, even if some tables already landed in localStorage).
3. `hasDomainCache` is true → `'app'` (just-finished onboarding on this device, or a pre-flag upgrade with a real cache). Paint immediately; the existing background pull may run.
4. Otherwise → `'gate'` (new device, empty or boot-gate-only cache).

Set `gtho_initial_pull_started` when the gate starts a first pull. Set `gtho_initial_pull_complete` only when that `pullAllRemote()` returns with `errors === 0`. Do not treat a partial pull (`errors > 0` with some rows merged) as complete, even if today's stamp logic writes `gtho_last_pulled_at`. Do not change the background-refresh stamp rule in this increment except as needed so the gate itself does not dismiss on a partial first pull.

Add both new keys to `USER_LOCAL_KEYS` in `src/data/cache-scope.js` so a sign-out or account/operation switch wipes them with the rest of the user cache.

### 2. App-level gate in `<main>`

After `paintApp` draws the header (sign-out and chrome stay available) and before the router paints a farm screen:

- If `decideFirstLoad` is `'app'`, current behavior: `initRouter` and `flush().then(() => pullAllRemote())`.
- If it is `'gate'`, render a first-load panel into `<main>` (`data-testid="first-load-status"`), keep the current hash / deep link, set `gtho_initial_pull_started`, and await `pullAllRemote()` (the in-flight dedupe already in `pull-remote.js` will collapse a second caller). On `errors === 0`, set `gtho_initial_pull_complete` and then `initRouter` so the intended screen (dashboard or the deep link) paints from the now-populated store. On failure or offline, stay on the panel (error + Retry). Retry runs `pullAllRemote()` again; `mergeRemote` is additive, which is fine.

Do not register the farm routes in a way that lets the user click Calendar / Animals / Feed and see an empty-farm empty state while the gate is up. Header nav should be inert, hidden, or should stay on the panel until the pull completes. Preferred: leave the header visible but do not mount the router until success, so nav has nowhere to go.

While the gate is up, the header sync indicator must show a syncing state (`sync.refreshing` / pending dot), not `sync.stale`. Tapping it must not start a second conceptual pull (in-flight dedupe already prevents a parallel pull).

### 3. Copy (`src/i18n/locales/en.json`)

New `firstLoad` section (do not overload `sync.refreshing` or `onboarding.checkingOperation`):

```json
"firstLoad": {
  "title": "Downloading your farm data…",
  "subline": "This happens once on a new device.",
  "slow": "Still working. A first download can take a minute on a slow connection.",
  "progress": "{done} of {total} tables",
  "offline": "Can't download your farm data. Check your connection and try again.",
  "failed": "Couldn't download your farm data. Try again.",
  "retry": "Retry"
}
```

`firstLoad.retry` may reuse the same word as `onboarding.retry`. Layout: title, subline, optional progress, optional slow line after 10 s, error + Retry when failed. `data-testid`s: `first-load-status`, `first-load-slow`, `first-load-progress`, `first-load-retry`. Style with existing boot-status / card typography; no new design-system color. No spinner requirement beyond existing patterns if one is already handy; the text is the requirement.

`FIRST_LOAD_SLOW_MS = 10000`. After 10 seconds with the pull still running, reveal `firstLoad.slow`. Clear the timer on success or error.

### 4. Progress (cheap, honest, optional-looking but specified)

The pull already walks released `SYNC_REGISTRY` tables one by one. Expose a real `{ done, total }` from that loop (callback on `pullAllRemote`, or a tiny status the panel can subscribe to). Show `firstLoad.progress` as a quiet line, not a fake percent bar. If a table fails, keep counting it as done and let the final `errors` path decide success vs Retry. No invented ETA.

### 5. Offline, mid-pull failure, and the next open

- **Offline at the start** of the first pull (`adapter.isOnline()` false, or `navigator.onLine === false`): show `firstLoad.offline` + Retry immediately. Do not paint the empty farm. Do not set `pullComplete`.
- **Failure / mid-pull drop** (table errors, network loss after some tables merged): show `firstLoad.failed` or `firstLoad.offline` as appropriate, plus Retry. Keep the already-merged rows in the store but do **not** reveal them behind the panel. Retry pulls again.
- **Tab killed mid-pull:** `gtho_initial_pull_started` is set, `pullComplete` is not, last-pulled may be unset. The next open hits rule 2 and shows the gate again, then retries. That is intentional, so a partial cache is not shown as a finished farm.
- **Successful first pull, then a later offline open:** last-pulled / `pullComplete` is set, cache exists → `'app'`. Normal offline use of the cached farm. No gate.
- **Genuinely empty farm** (member, pull completed with no groups / events): after the gate dismisses, the existing empty states are correct and should appear.

### 6. Must not happen

- No flash of the first-load panel on a normal open that already has `gtho_last_pulled_at`, `gtho_initial_pull_complete`, or a real domain cache (onboarding just finished; returning user).
- Do not block or re-gate a background refresh, visibility/online pull, or a manual header refresh after the first pull has completed.
- Do not send an existing member into the new-operation wizard (OI-0191 / boot-gate unchanged).
- Do not change assistant / connector / #563 behavior.
- Do not rewrite genuine empty-state copy.

## Acceptance criteria

Unit (new `tests/unit/first-load.test.js` around `decideFirstLoad`, plus existing boot / cache-scope tests updated for the new keys):

- Empty / boot-gate-only cache, no last-pulled, not complete → `'gate'`.
- `lastPulledAt` or `pullComplete` set → `'app'`, even if the store is momentarily empty.
- `hasDomainCache` true and started/complete unset → `'app'` (onboarding / upgrade).
- `pullStarted` true, `pullComplete` false → `'gate'` even when some domain rows exist (resume).
- Gate is not used for a second `pullAllRemote` after complete.
- Partial first pull (`errors > 0`) does not set `pullComplete` and leaves the panel in the error state.
- New cache-scope keys are wiped by `clearLocalUserData`.
- i18n keys resolve.

E2E or a documented manual pass (clear site data for `getthehayout.com`, sign in as a member of an existing operation):

- First open shows "Downloading your farm data…" (and the subline), not the empty dashboard, not "No groups set up yet", not "0 head · 0 groups".
- When the pull finishes, Home shows the real farm (or the genuine empty states if the farm has no groups).
- A deep link (`#/animals`, `#/events`) stays on the gate and then opens that screen, not an empty-farm empty state.
- Throttle the network: after ~10 s the slow line appears; the panel remains until the pull finishes.
- Offline before the first pull (DevTools offline, or airplane mode): error + Retry, no empty farm. Retry after going back online completes the pull.
- Reload after a successful first pull: Home paints from cache with no loading flash; a background refresh may run.
- Sign out / sign in as the same user on a cleared device repeats the gate; a cached device does not.

## Constraints and traps to avoid

- OI-0149's paint-first rule is still the right behavior once a cache exists. Do not await `pullAllRemote()` on every boot.
- `getLastPulledAt() === null` is not enough by itself: onboarding creates local farms / classes before any pull, and a mid-pull kill can persist a partial cache. Use the four-part detector above.
- Today's `gtho_last_pulled_at` stamp on `pulled > 0 || errors === 0` can mark a partial pull. The gate must use `errors === 0` / `gtho_initial_pull_complete`, not that stamp alone.
- Header stale-dot (`!lastPulled`) will lie during first load unless the panel forces a syncing state.
- `needsOnboarding()` is only "no local operations." It is not a first-load detector (OI-0191).
- Keep the membership boot-status ("Checking your operation…") as it is; the first-load panel comes after the boot gate decides `'app'`.

## Pinned contracts and library surfaces

- `src/main.js` `showApp` / `resolveEmptyStore` / `paintApp` / `flushThenPull`
- `src/data/pull-remote.js` `pullAllRemote`, `getLastPulledAt`, in-flight dedupe, progress hook to add
- `src/data/cache-scope.js` `USER_LOCAL_KEYS`
- `src/data/store.js` `mergeRemote` persist-per-table, `beginBatch` notify batching
- `src/ui/header.js` `getSyncState` / stale vs syncing
- `src/features/auth/boot-gate.js` (unchanged rules)
- `src/i18n/locales/en.json`
- `src/features/dashboard/index.js` empty states (must not show during the gate)

## In-scope decisions Build would otherwise invent

- (empty — locked above)

## Explicitly deferred

- Incremental / since-`updated_at` pull (OI-0149 phase 2): deferred; this increment still ships a full first `pullAllRemote` with table-count progress.
- Tightening `gtho_last_pulled_at` so background refreshes also refuse to stamp on partial errors: deferred; only the first-load gate is required to ignore a partial as complete.
- Rewriting genuine empty-state copy on Home / Calendar / Animals / Feed: deferred; those states stay valid after a completed pull.
- Offline writes, queue UX, and the 15-minute stale threshold: unchanged.
- Languages other than `en`.
- #563 connector go-live and Can save.

## Docs block

UX docs **do** need an update. This docs tip adds `V2_UX_FLOWS.md` §17.0 (First load on a new device) and a changelog row. The implementation PR should point at this brief and at this docs branch / SHA (or the landed docs PR). `PROJECT_CHANGELOG.md` gets a row in the implementation commit. No schema or CALC change. `OPEN_ITEMS.md` is not updated (Forgejo issue, no new OI number).

## References

- Tim t2033u, 2026-12-05 5:41 PM ET, via Orchestrator
- `src/main.js`, `src/data/pull-remote.js`, `src/features/auth/boot-gate.js`, `src/features/dashboard/index.js`, `src/ui/header.js`
- OI-0149 paint-first (`github/issues/GH-45_OI-0149_cold-boot-pull-blocks-paint.md`) — kept for cached opens
- OI-0191 / boot-gate — empty cache is not proof of a new operation
- #478 cache-scope (`src/data/cache-scope.js`)
- `V2_UX_FLOWS.md` §17
