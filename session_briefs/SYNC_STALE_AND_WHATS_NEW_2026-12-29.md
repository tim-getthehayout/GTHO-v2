# Sync status stays "Stale · refresh now" after a fresh load, and What's new re-announces same-day additions (2026-12-29)

**Status:** LOCKED (ready for build) for the sync-status fix only. Design, Tuesday Dec 29, 2026 (Orchestrator `ask-hrlxxq` on Tim `t2785u`). The What's new question from the same report is **not** locked here; see §6 for Tim's options.
**Source:** Tim `t2785u` (Tue Dec 29, 2026, 5:28 AM ET, desktop, build `b2026-12-29.0200-fdb4e14`): "Wondering if there is an issue with the sync status. Seems to say stale even when the data has only been refreshed 5 minutes ago?" The bottom-left sidebar strip showed "Stale · refresh now" with its clock icon.
**Inspected:** read-only checkout `/workspace/gtho-test/sha-fdb4e14b8cb1`, HEAD `fdb4e14b8cb1fb1dd4812105d1c3dc4fc9ea9205`. `RELEASED_SCHEMA_VERSION = 79`.
**Branch:** `fix/sync-status-refresh-after-pull`, cut from current `main`.
**Scope:** 100% client-only. No SQL, migration, `supabase/`, `src/calcs/`, service worker, connector or edge-function change. Schema stays 79.
**Decisions for Tim:** none for the sync fix.

## 1. Verdict

Real bug. The stored last-pull time is updated correctly. The sidebar strip and the header sync button are drawn once, before the background pull finishes, and nothing redraws them when that pull succeeds.

## 2. Cause

**What "Stale" keys off.**
- Timestamp source: `getLastPulledAt()` (`src/data/pull-remote.js:19-24`), read from localStorage key `gtho_last_pulled_at` (`:14`).
- Written as `Date.now()` epoch ms after a pull cycle (`src/data/pull-remote.js:224-228`). It is not a per-table watermark, and it moves even when no rows changed (a background pull stamps when `pulled > 0 || errors === 0`).
- Threshold: `STALE_THRESHOLD_MS = 15 * 60 * 1000` (`src/ui/sync-indicator.js:9`). `presentSyncState` returns `sync-stale` / "Stale · refresh now" when the adapter is idle and `!lastPulled || Date.now() - lastPulled > 15 min` (`src/ui/sync-indicator.js:161-165`).
- Both the header button and the desktop strip use this through `getSyncState()` (`src/ui/header.js:513-522`).

**Why it stays Stale after a fresh load.**
1. `paintApp` draws the header, including the strip, from the stored time (`src/main.js:560`), then starts the boot pull in the background: `syncAdapter.flush().then(() => pullAllRemote())` (`src/main.js:591`). Nothing runs after that pull resolves.
2. The visibility and online pulls (`src/main.js:505-516`, `flushThenPull` at `:594-597`) also do not redraw the indicator.
3. `refreshSyncIndicator()` (`src/ui/header.js:710-728`) is called only from the first-load gate (`src/main.js:577`, new devices only) and after the Sync status sheet's own Refresh action (`src/ui/header.js:1152`). The adapter's status listeners are not wired to it.
4. So when the previous pull on that device is more than 15 minutes old (for example the first open of the morning), the strip is drawn as Stale, the boot pull succeeds seconds later and stamps "now", and the strip keeps saying Stale until the sheet's Refresh action or a header rebuild. Opening the sheet reads the state live (`src/ui/header.js:1095-1097`), so the sheet can show the fresh state while the strip behind it still says Stale.

**History.** Before `168ca579` (May 3, 2026, OI-0149 paint-first boot), `showApp` awaited `flush()` and `pullAllRemote()` and only then called `renderHeader`, so the indicator was drawn after the boot pull. OI-0149 moved the pull after first paint and added no redraw. `V2_INFRASTRUCTURE.md:710` already says the visibility handler "re-renders the sync indicator so its post-pull state is correct"; that redraw was never built. The bug is old. It was not introduced by #801.

**Reproduction.** jsdom/vitest copy of `tests/unit/main-boot.test.js` with the real header, an idle adapter, and `getLastPulledAt` mocked to 2 hours ago; the mocked pull sets it to now. Result on `fdb4e14b`: strip `sync-stale` / `sync.stale` before the pull, still `sync-stale` after the pull resolved with the stamp 52 ms old, and still `sync-stale` after a `visibilitychange` pull. Scratch copy: `/workspace/gd226/repro/tests/unit/gd226-stale-repro.test.js`.

**Not the cause.**
- #836 and #838 are not involved. #838 changed `cache-scope.js` only by adding `MAP_RANGE_END_KEY` to `USER_SESSION_KEYS` (sessionStorage). `gtho_last_pulled_at` was already in `USER_LOCAL_KEYS` (`src/data/cache-scope.js:22`) and is removed only by `clearLocalUserData()` on logout, account/operation switch, or a refused bot login. #836/#838 changed `src/pwa/update.js`, which does not read or write the sync stamp.
- No timezone or units bug: both sides are `Date.now()` epoch ms.
- The pull does record success on boot, visibility and online.

**Related honesty gap (same indicator).** Nothing redraws the indicator as time passes, so a tab left open and idle for more than 15 minutes keeps showing the old "Synced · last refresh {time}" label. `V2_INFRASTRUCTURE.md:697` says stale means the last pull is older than 15 minutes.

## 3. Exact behavior

1. **Redraw after every pull.** Every `pullAllRemote()` call that the app starts on its own (boot pull in `paintApp`, `online`, `visibilitychange`, and the first-load gate) redraws the header sync button and the desktop strip with `refreshSyncIndicator()` after the pull settles, whether it succeeded, failed, was offline or was discarded. The redraw reads the current state; it does not assume success. A failed or offline pull therefore keeps showing the honest state (Stale, Offline or Sync error).
2. **Redraw when the push status changes.** Subscribe the indicator to the current adapter's `onStatusChange` so Syncing, Sync error, Offline and Signed out appear and clear without waiting for another render. After an account switch, the subscription follows the new adapter (listeners are bound once; see `src/main.js:503-504`).
3. **Time passing.** While the page is visible, re-evaluate the indicator at least once a minute, so it turns to "Stale · refresh now" once the last pull is more than 15 minutes old, and leaves Stale after a pull. Hidden pages do no work; on becoming visible, re-evaluate once (the existing visibility pull then redraws again when it settles).
4. **Unchanged.** The 15-minute threshold, the storage key, the stamp rule in `pull-remote.js`, the six states, their icons and text labels, the Sync status sheet, and Settings parity. Each state keeps its distinct icon plus text; no state is shown by color alone.
5. **No extra network.** The timer only redraws; it does not pull.

## 4. Files to touch

- `src/main.js`: redraw after the boot, online and visibility pulls settle; wire the status-change and minute redraw.
- `src/ui/header.js`: only if a small exported helper is needed for the timer or subscription.
- `src/features/auth/first-load.js`: only if the gate path does not already redraw after its pull.
- Tests in §5 and docs in §7.

Not touched: `src/data/pull-remote.js` stamp logic, `src/ui/sync-indicator.js` mapping, `src/pwa/`, `supabase/`. If Build finds another file is required, report it to Design first.

## 5. Required regression tests

Behavioral jsdom tests. Source-text checks alone do not satisfy this section. Tests 1 and 2 must fail on `fdb4e14b` and pass with the fix.

1. **Main regression (Tim's case):** cached open, `gtho_last_pulled_at` 2 hours ago, idle adapter. Boot, let the mocked boot pull succeed and stamp now. The desktop strip `[data-testid="dsk-sync-strip"]` and the header button show `sync-ok` and the "last refresh {time}" label, not `sync-stale`.
2. Visibility: strip shows Stale; tab becomes visible; the visibility pull succeeds; strip shows `sync-ok`. Same for `online`.
3. Failed pull: boot pull resolves with `errors > 0` and `pulled: 0` (stamp not advanced). Strip still shows Stale (or the error state), not ok.
4. Offline pull: resolves `offline: true`; strip shows Offline, not ok.
5. Time passing: fresh state, fake timers, advance 16 minutes with no pull while visible; strip shows `sync-stale` with the clock icon and the text "Stale · refresh now". Hidden page: no timer redraw work.
6. Push status: adapter status changes to `syncing` then `idle`; indicator follows.
7. First-load gate still shows "Refreshing…" while active and the correct state after it completes.
8. Existing sync tests keep passing: `tests/unit/sync-indicator.test.js`, `tests/unit/sync-a11y-parity.test.js`, `tests/unit/main-boot.test.js`, `tests/unit/pull-remote-timestamp.test.js`.

**Rule 6:** tests 1 and 5 run in CI.

**Playwright evidence:** production build, desktop. Seed `gtho_last_pulled_at` to 2 hours ago, load signed in, wait for the boot pull, screenshot the bottom-left strip showing the fresh label with its check icon. Then a second screenshot is not required for the timer.

## 6. What's new after a manual refresh: findings, not a locked fix

Tim `t2785u`: "I did not get an app update message or What's new when I refreshed the page to get the preg check changes."

- **Update banner:** by design. A manual reload loads the current build, so there is no newer version to announce. `session_briefs/UPDATE_PROMPT_DETECTION_FIX_2026-12-28.md` §2.8: "A fresh load or manual reload of the current build shows no banner (OI-0352)."
- **What's new never auto-opens.** The What's new sheet opens only from the header button (`src/ui/header.js:137-142`), Settings, or the toast action.
- **The "App updated" toast** ("App updated" with a "What's new" action, `src/pwa/whats-new.js:172-182`) shows once per signed-in load when the latest release **id** differs from `gtho_whats_new_last_seen` (`decideReleaseNotice`, `:68-89`; `runAppUpdateNotice`, `:130-170`). It lasts 10 seconds (`:176`). It is not limited to the Update now path: `maybeAnnounceAppUpdate()` runs on every signed-in paint (`src/main.js:570`), including a manual reload. The sessionStorage key `gtho_pwa_update_accepted` (`src/pwa/update.js:7`) only controls the reload after Update now.
- The toast writes the latest id as soon as it shows (`src/pwa/whats-new.js:155-165`), and opening What's new also stores it (`:308-314`). There is no unseen badge on the What's new button.
- **Release notes exist.** `src/data/release-notes.js:5-16` has entry `2026-12-28` with lines for #832 feed history, #834 printing, #835 map date range, and #837 rechecks. #833 corrected #832's collapsed list; #836 and #838 are not farmer-visible. No shipped-doc gap.
- **Why no toast this morning:** every build from #832 (Dec 28, 4:50 PM ET) through `fdb4e14` carries the same latest id `2026-12-28`. `AGENTS.md:120` puts each farmer-visible PR on "the entry for the ship date when one exists", and says a PR with no farmer-visible change adds nothing "so the release key stays the same and no 'App updated' notice is shown". Once Tim saw the toast or opened What's new on any Dec 28 build, later Dec 28 builds, including the preg-check rechecks, do not notify again. If he had not yet seen it, the toast should have appeared for 10 seconds after the update check settled.
- `src/pwa/whats-new.js` has not changed since `16a22b69` (Dec 20). #836/#838 are not involved.

Verdict: by design under OI-0352 and `AGENTS.md:120`. Whether later same-day changes should be flagged is a product decision for Tim.

### 6.1 Locked fix (Tim card `t2786s11008`, 5:35 AM ET Dec 29, option B)

Tim picked: "Show the 'App updated' popup again whenever that day's entry gets new lines."

Exact behavior:
1. **Fingerprint.** Compute a stable signature of the latest release entry from its id plus its displayed lines, in order, after i18n. Use a small deterministic string hash such as djb2 or FNV-1a, hex. No crypto is needed.
2. **Storage.** Add localStorage key `gtho_whats_new_last_seen_sig` next to `gtho_whats_new_last_seen`. Write both together wherever the id is written today: when the toast shows (`whats-new.js:155-165`) and when What's new opens (`:308-314`).
3. **Decision (`decideReleaseNotice`).** Show the "App updated" toast when the latest id differs from the stored id (today's rule), **or** when the id matches but the stored signature is missing or differs. A missing signature with a matching id shows the toast once; that's the upgrade path, and it's intended. The first-ever-load behavior for a device with no stored id stays exactly as it is today.
4. **Toast unchanged.** It still reads "App updated", still has the "What's new" action, still lasts 10s, and still appears at most once per signed-in load. It's text, not color.
5. **No other changes.** No auto-open, no badge, and the update banner logic is untouched. `gtho_whats_new_last_seen*` is per device and isn't cleared by `clearLocalUserData()` unless it already is today; keep the current behavior.
6. **Same-day edits.** Any change to the latest entry's lines re-announces it, including a wording fix. Build and Design should only edit an existing same-day line when the change is farmer-visible. Record this in `AGENTS.md:120`.

Required tests (vitest, jsdom):
- Same id and same lines: no toast.
- Same id with a line added: toast shows, then both keys are written, then a reload shows no toast.
- New id: toast shows (regression of today's rule).
- Stored id matches but the signature key is missing: toast shows once, then it doesn't show again.
- Opening What's new writes both keys, so a later load with the same lines shows no toast.
- A device with no stored id behaves exactly as before (snapshot the current first-load outcome).
- The signature is deterministic across loads and ignores object key order and whitespace-only changes around lines, if lines are trimmed today.

## 7. Docs

Bundle in the same PR:
- `V2_INFRASTRUCTURE.md` §9: state that the indicator redraws after every automatic pull settles, on adapter status changes, and at least once a minute while visible.
- `PROJECT_CHANGELOG.md` and `PROJECT_STATUS.md`: record both fixes.
- `AGENTS.md:120`: adding or changing a line on an existing same-day entry now re-shows the "App updated" toast; edit same-day lines only for farmer-visible changes.
- `V2_UX_FLOWS.md` (What's new / OI-0352 section, wherever the toast rule lives in current docs): the toast shows when the latest entry id or its lines change.
- `src/data/release-notes.js`: one `2026-12-29` line covering both (e.g. "The sync status now updates after each refresh, and you'll see "App updated" again when the day's What's new gets new lines.").
- This brief lands at `session_briefs/SYNC_STALE_AND_WHATS_NEW_2026-12-29.md`.

PR body `## Docs` line: `Docs: session_briefs/SYNC_STALE_AND_WHATS_NEW_2026-12-29.md (bundled V2_INFRASTRUCTURE.md §9, V2_UX_FLOWS.md, AGENTS.md, PROJECT_CHANGELOG.md, PROJECT_STATUS.md)`.

## Open product questions

None. What's new was decided by Tim card `t2786s11008` (option B), locked in §6.1.
