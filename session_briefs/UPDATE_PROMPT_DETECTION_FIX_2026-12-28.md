# App update prompt: check while a tab stays open

**Status:** LOCKED (ready for build). Design, Monday Dec 28, 2026 (Orchestrator `ask-viod7g` / `ask-ygicib` on Tim `t2780u` / `t2781u`).
**Source:** Tim `t2780u` (Mon Dec 28, 2026, 6:55 PM ET, desktop): "for some reason the update app did not show". Tim `t2781u` (6:56 PM ET): "it was open the whole time". Builds: `b2026-12-28.2221-db0f7e8` (live 5:21 PM ET) to `b2026-12-28.2348-ecbd3ed` (live 6:48 PM ET).
**Inspected:** read-only checkout `/workspace/gtho-test/sha-ecbd3ed00aab`, HEAD `ecbd3ed00aabe1baa8ab3d4bc131786304e81093`. The update code is identical in `db0f7e87`. `RELEASED_SCHEMA_VERSION = 79`.
**Branch:** `fix/update-prompt-periodic-check`, cut from current `main` (keep one active branch per stream).
**Scope:** 100% client-only update detection. No SQL, no migration, no `supabase/` change, no service worker change, no `src/calcs/` change, no connector change, no edge redeploy. Schema stays 79.
**Decisions for Tim:** none. The 5-minute interval is a Design default.

## 1. Cause

- `src/pwa/update.js:356-377` checks for updates after service worker registration (`:377`), when a new worker installs (`:359-367`), on `document` `visibilitychange` to visible (`:368-372`), and on `window` `pageshow` (`:373-376`).
- There is no timer, and no `focus` or `online` listener for updates. A desktop tab that stays visible and active never checks again, and switching from another application back to a still-visible browser window does not fire `visibilitychange`.
- The original OI-0192 spec, `archive/github/issues/GH-59_OI-0192_pwa-update-prompt.md`, §6, explicitly said "No interval timer." This brief supersedes only that restriction and §10's statement that resume is the check.

Not the cause:
- **Caching.** `version.json` is fetched as `version.json?t=<Date.now()>` with `cache: 'no-store'` (`src/pwa/update.js:220-232`); the worker is registered with `updateViaCache: 'none'` (`:356`). Live GitHub Pages sends `cache-control: max-age=600`, but these checks bypass the browser cache.
- **Stamp comparison.** `decideUpdateAction` (`src/pwa/update.js:20-46`) compares the remote stamp with the bundled `__BUILD_STAMP__` by exact string equality. `vite.config.js:21-55` writes one stamp into the bundle, `version.json`, and the service worker.
- **Dismissal.** Later (`src/pwa/update.js:262-265`) sets an in-memory flag (`:102`), reset on visibility or `pageshow`. No persistent dismissal exists.
- **Displayed stamp.** Header, version sheet, Settings and login all show the bundled stamp through `src/ui/build-stamp.js:10-14`, not a fetched `version.json`.

Playwright reproduction (local production builds, desktop, signed-out shell, external hosts blocked): after the initial startup checks settled, switching the server to a new build left the open tab on the old stamp with no banner, including after focus, online, and hash navigation. `visibilitychange` and `pageshow` showed the existing banner. A manual reload loaded the new build without a banner.

## 2. Exact behavior

1. **Periodic check.** Once service worker registration succeeds in `initPwa()`, start one interval of **5 minutes (300,000 ms)**. Each tick calls the existing check only if `document.visibilityState === 'visible'`. Hidden ticks make no request. Same behavior for signed-in and signed-out screens, desktop and mobile.
2. **Focus.** On `window` `focus`, if the page is visible, run the existing check, unless any update check started less than **60 seconds** earlier. This covers returning to a visible browser window from another application.
3. **Online.** On `window` `online`, if the page is visible, run the existing check immediately (subject to the in-flight rule below), without the 60-second focus limit.
4. **One registration, one timer.** Repeated `initPwa()` calls must not add timers or listeners. Dev builds and browsers without service workers keep their current no-op behavior. Keep the existing startup, worker-install, `visibilitychange`, and `pageshow` triggers unchanged, including their dismissal resets.
5. **Shared check.** New triggers reuse the existing check: `registration.update()`, then the cache-busted `version.json` fetch, then `decideUpdateAction`. If a check is already in flight, a new trigger does nothing extra; it must not create parallel checks or an ever-growing queue. Existing triggers keep their current queue behavior.
6. **Later is preserved.** Timer, focus, and online checks do **not** clear `updateDismissed`. A dismissed banner returns only on the existing `visibilitychange` / `pageshow` events or a new page load.
7. **UI unchanged.** Keep the persistent text banner "A new version of GTHO is ready." with **Update now** and **Later**. Do not add a color-only indicator, and do not move keyboard focus to the banner.
8. **No automatic reload.** New checks never reload the page, never send `SKIP_WAITING`, and never change the displayed build stamp. Open sheets and unsaved input stay as they are. A fresh load or manual reload of the current build shows no banner (OI-0352).
9. **Failures.** A failed offline check stays silent; the next tick or trigger tries again. Do not add stored dismissal or seen state.

## 3. Files to touch

- `src/pwa/update.js`: add the triggers in §2.
- `tests/unit/pwa/update-periodic.test.js` (new): regression tests in §4.
- Docs in §5.

Not touched: `public/sw.js`, `src/pwa/banner.js`, `src/pwa/whats-new.js`, `src/ui/build-stamp.js`, `vite.config.js`, `supabase/`. Minimal changes elsewhere in `src/` are not expected; if Build finds one is required, report it to Design first.

## 4. Required regression tests

Behavioral jsdom tests with fake timers, calling `initPwa()` with a mocked service worker registration and mocked `version.json`. Source-text checks alone do not satisfy this section. The main regression test must fail on `ecbd3ed0` and pass with the fix.

1. **Main regression (Tim's case):** start a visible page whose local stamp and remote stamp are A. Wait for the initial check. Change `version.json` to B. Without any visibility, focus, or `pageshow` event, advance 5 minutes. Exactly one visible `pwa-update-banner` shows "A new version of GTHO is ready.", and no reload or `SKIP_WAITING` occurred.
2. Still-current page: several ticks with remote stamp A show no banner, even if a waiting worker reports A.
3. Hidden page: hide it, change to B, advance several intervals; no new version requests. Make it visible; the existing visibility check shows the banner.
4. Focus: after at least 60 seconds, change to B and fire `focus`; banner appears. Another focus within 60 seconds adds no check.
5. Online: after a failed check, restore the network with remote B and fire `online`; banner appears.
6. Later: dismiss the banner; timer and focus checks keep it hidden; `visibilitychange` to visible brings it back.
7. Repeated `initPwa()` starts only one interval. If a check is still in flight, a timer or focus trigger starts no parallel check.
8. Existing update tests continue to pass, including `tests/unit/pwa/update.test.js`, `tests/unit/pwa/update-responsive.test.js`, `tests/unit/oi-0352-app-updates-whats-new.test.js`, and `tests/unit/mobile-header-pwa-pr-a.test.js`.

**Rule 6:** test 1 runs in CI, so removing periodic detection fails the build.

**Playwright evidence:** production build, desktop and mobile. Load build A, let startup checks settle, serve a different `version.json` and service worker (or at minimum a different `version.json` to isolate the timer), and advance the browser clock 5 minutes without changing visibility. Record a screenshot of the visible text banner. Confirm the same page did not reload, and that a manual reload into the new build shows no banner.

## 5. Rollout note

Tabs already running an older build do not gain this fix until they load the build containing it. That first transition may still need a tab switch or a manual reload.

## Docs

Bundle in the same PR:
- `V2_INFRASTRUCTURE.md` §7.3: add the update-check triggers, the 5-minute visible interval, and the unchanged user-confirmed update behavior.
- `DOCS_MAP.md` (line for `src/pwa/`): point to this brief.
- `PROJECT_CHANGELOG.md` and `PROJECT_STATUS.md`: record the fix.
- This brief lands at `session_briefs/UPDATE_PROMPT_DETECTION_FIX_2026-12-28.md`.

PR body `## Docs` line: `Docs: session_briefs/UPDATE_PROMPT_DETECTION_FIX_2026-12-28.md (bundled V2_INFRASTRUCTURE.md §7.3, DOCS_MAP.md, PROJECT_CHANGELOG.md, PROJECT_STATUS.md)`.

## Open product questions

None.
