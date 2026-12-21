# Settings: Assistant activity becomes an entry row that opens its own screen (OI-0307)

**Status:** **SPEC'D — READY FOR BUILD** (docs only; client-only, no SQL, no migration, no redeploy, no prod write). May ride in guided-setup PR A (`fix/guided-setup-composer`) if that PR has not gone to Bridge; otherwise its own tiny PR (§4).
**Authority:** Tim **t2150u** (12:04 PM ET Dec 10, via Orchestrator): "the assistant log is currently directly on settings so it expands that screen as it grows. It should just be accessed from there but not show there."
**OI:** **OI-0307** (new).

## 1. Where it is today (origin/main `87274114`, live `50278cb6`)
- "The assistant log" = the **Assistant activity** card in Settings: `renderAssistantActivitySection()` in `src/features/connector/activity-list.js`, mounted from `src/features/settings/index.js` (~L98), directly under **Connected assistants**. Test id `settings-assistant-activity`, title `assistantActivity.title` = "Assistant activity".
- It renders the list **inline**: first page 50 rows (`PAGE_SIZE`), **Show more** adds 50, weekly summary rows below the raw 90 days. Every **Show more** makes the Settings page longer.
- Visible to every farm member (owner, admin, team_member); other roles remove the card. Only owner/admin see which assistant and the **Assistant** filter.
- Read-only. There is **no clear or export action** to carry over.
- Not the guided-setup session list (`src/features/onboarding/client/guided-settings.js`, `guided-sessions`), which is short and stays as it is.

## 2. Spec (client-only)
1. **Settings entry row.** In the same slot (under Connected assistants), Settings shows a card with title **Assistant activity**, the existing intro line (`assistantActivity.intro`) as the hint, and one button **Open Assistant activity** (style like `tools-row` / `settings-calculations-link` in `src/features/settings/tools-section.js`). Keep test id `settings-assistant-activity` on the card; button test id `settings-assistant-activity-link`.
   - The entry row makes **no activity read**. No count or last-entry date (keeps Settings fast; not requested).
   - Same visibility as today: every farm member; removed for other roles.
2. **Own screen.** New route **`#/settings/assistant-activity`**, mirroring the Settings sub-screen pattern of the Calculations screen (`src/features/settings/calculations.js`, `CALCULATIONS_ROUTE` `#/settings/calculations`, registered in `src/main.js` `registerAppRoutes()`). Register `ASSISTANT_ACTIVITY_ROUTE = '#/settings/assistant-activity'` the same way. Router strips `?`, so no clash with the hidden reviewer route `#/assistant-activity/review`.
3. **Move the list unchanged.** The screen holds the current heading, intro, owner/admin assistant filter, rows, before/after details, weekly summaries, Show more, empty states and load-failed message. Refactor: split `renderAssistantActivitySection` into the entry row and a screen renderer that reuses the same list code (e.g. `renderAssistantActivityScreen(container)`); the role check moves to the screen and removes/redirects for non-members, as today.
4. **Back.** Top-left button **← Settings** → `navigate('#/settings')`, same as `calculations-back` (`t('calculations.back')`). Browser back also works (hash route).
5. **Return position.** Leaving via ← Settings lands at the top of Settings (router re-renders Settings). Acceptable; no scroll restore.
6. **Not in scope:** clear/export, counts, new filters, server or DB changes, the guided-setup session list.

## 3. Acceptance and tests
- A1. Settings shows the entry row and **no** `activity-list`, `activity-row`, `activity-filter` or `activity-show-more` element.
- A2. Tapping **Open Assistant activity** goes to `#/settings/assistant-activity`, which shows the list exactly as the card did (member view, owner/admin view with filter and assistant names, weekly rows, Show more, empty, filtered empty, load failed).
- A3. **← Settings** returns to `#/settings`.
- A4. Non-members (unknown role, bot) see neither the entry row nor the screen content.
- A5. Settings makes no connector activity request for the entry row.
- Tests: update `tests/unit/connector/activity-list.test.js` so list cases run against the screen; add cases for A1 (entry row only), A2 (route renders list), A3 (back), A4 (role), A5 (no read on Settings).

## 4. PR A fit
**Fits.** PR A (`fix/guided-setup-composer`, tip `7f5e5b1`) is client-only Settings/chat polish (§18.3) with no redeploy. Its files are `onboarding/client/{chat,guided-settings,setup-checklist}.js`, `styles/main.css`, onboarding tests, `en.json` and `PROJECT_CHANGELOG.md`. Overlap with this fix is only `en.json` (new button/back copy) and the changelog, so the conflict risk is low. Fold it in if PR A is still open when this lands; otherwise ship it as its own tiny PR right after.
