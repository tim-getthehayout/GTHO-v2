# Historical observation time prompt: hint says "confirm" with no Confirm time button (LOCKED)

**Status:** LOCKED (Dec 26, 2026, ~7:55 AM ET). Ready for GTHO Build off `main` `5dfeec6485abd9f64c9f3b36f7c0026dad412002` (PR #811 merged and live, stamp `b2026-12-26.0142-5dfeec6`).
**Source:** Live user bug from Tim (`t2694u`, Dec 26, 2026 7:45 AM ET, macOS Safari, desktop), relayed by Orchestrator `ask-5epsyb`: "I am correcting hay deliveries and feed checks and the historical feed check is asking me to confirm a time for teh feed check. The time is there but the button to confirm it is not." Screenshot: new **Feed pool check**, Date `12/23/2026`, Time showing `03:30 PM`, hint "Enter or confirm the time for this historical observation.", no Confirm time button.
**Base:** `main` `5dfeec6485abd9f64c9f3b36f7c0026dad412002`. Every `file:line` below was read from that tree (box clone `/workspace/gtho-test/sha-5dfeec6485ab`, HEAD `5dfeec64…`).
**Branch:** one branch, `fix/historical-time-prompt`.
**Surface:** Client UI, i18n, unit tests and docs only. 0 diffs under `supabase/`, `src/features/onboarding/`, `stored-feed-budget.js`. `RELEASED_SCHEMA_VERSION = 75` (`src/data/schema-release.js:30`), `HELD_SCHEMA_VERSIONS = []` (`:219`), `TOOL_VERSION = '16'` (`src/features/connector/server/config.js:21`) unchanged. No SQL, no migration, no prod data writes, **no `gtho-mcp` redeploy**.
**Import check (Design, `5dfeec64`):** static import walk from `supabase/functions/gtho-mcp/index.js` (181 modules) and `supabase/functions/gtho-onboarding/index.js` (212 modules). Neither reaches `src/ui/explicit-observation-time.js`, `src/features/feed/pool-forms.js`, `src/features/feed/check.js`, `src/features/events/edit-feed-check.js`, `src/features/events/feed-entry-inline-form.js`, `src/i18n/locales/en.json` or `src/data/release-notes.js`.
**Open questions:** none.

---

## 1. Current behavior (verified)

`src/ui/explicit-observation-time.js`:
- `:14` hint = `manualEntry.explicitTime` ("Enter or confirm the time for this historical observation.") whenever the date is not today and `state.explicitTimeDate !== dateInput.value`, **even when `timeInput.value === ''`**.
- `:16` `confirm.hidden = !historical || state.explicitTimeDate === dateInput.value || !timeInput.value`. With no committed time the button is hidden.
- `:18-25` date `change`: when the date changes to a day that is not today, `:22` clears `state.time` and `timeInput.value`, and `:21` sets `explicitTimeDate = null`.
- `:26-29` `entered()` (time `input`/`change`): `:28` sets `state.explicitTimeDate = dateInput.value` **even when `timeInput.value === ''`**.
- `:33-36` `validateObservationTime`: throws `manualEntry.explicitTime` when the date is not today and (`!state.time` or `explicitTimeDate !== state.date`).

Design reproduced in jsdom on `5dfeec64` (fake today 2026-12-26):
1. New check, change Date to 2026-12-23: `timeInput.value === ''`, hint `explicitTime`, `confirm.hidden === true`, state `{date:'2026-12-23', time:'', explicitTimeDate:null}`, Save throws `explicitTime`.
2. Then enter 14:00: hint `timeReadback`, hidden true, confirmed. Then clear the time: hint `timeReadback` (renders "Time: 00:00"), `explicitTimeDate` still `'2026-12-23'`, Save still throws. **Secondary bug confirmed (`:28`).**
3. Edit an existing historical check (time 15:30, `explicitTimeDate` null): hint `explicitTime`, `confirm.hidden === false`, "Confirm time 15:30". Clicking it confirms. **Edit path is correct today.**
4. Setting `timeInput.value = '15:30'` with no `input`/`change`, then `blur`: stays unconfirmed (no blur listener today).

**Cause of Tim's screen:** a new Feed pool check backdated to 12/23 clears Time in code. The hint then asks him to "confirm", but Confirm time is hidden because there is no committed time. The Time box showing `03:30 PM` while `value === ''` fits Safari leaving a partly filled time uncommitted (Design did not reproduce Safari itself). Before PR #810, `.btn-xs { display: inline-block; }` (`main.css:624`) beat the browser `[hidden]` rule, so a dead "Confirm time —" button showed; `.btn[hidden] { display: none; }` (`main.css:664`, PR #810) hid it and exposed the misleading hint. **Keep `.btn[hidden]`.** No CSS change.

## 2. Callers, locales, tests (audit)

Live schema is 75, and `poolWritesEnabled()` is `RELEASED_SCHEMA_VERSION >= 43` (`src/features/feed/pool-ledger.js:17`), so the live feed-check screens are the pool forms.

| Caller | Where | Initial state | Notes |
|---|---|---|---|
| `renderPoolCheckForm` new (`check = null`) | `src/features/feed/pool-forms.js:18-21`, mounted by `check.js:40` | time = now, `explicitTimeDate = date` (today) | Backdating clears time → Tim's screen. |
| `renderPoolCheckForm` edit | same `clocks()`, mounted by `edit-feed-check.js:329` | time = saved time, `explicitTimeDate = null` | Historical edit shows Confirm time correctly. |
| `renderPoolTransferForm` (Move feed pool) | `pool-forms.js:142` via `clocks(panel)` | same as new check | Same backdating bug. |
| `openFeedCheckSheet` legacy | `src/features/feed/check.js:144-145` | today, `explicitTimeDate = today` | Only when schema < 43. Same module, inherits fix. |
| `openEditFeedCheckDialog` legacy | `src/features/events/edit-feed-check.js:349-350` | saved time, `explicitTimeDate = null` | Only when schema < 43. Inherits fix. |
| `openAddMode` / `openEditMode` hay delivery | `src/features/events/feed-entry-inline-form.js:74, 85, 342` | `explicitTimeDate = null` | Add mode opens with `explicitTimeDate = null` on **today** too; not historical, so readback shows. If the event window clamps the add date to a past day (`clampDateToEvent`, `:73`), the form opens historical with the current time and correctly shows Confirm time. |

- No caller writes `timeInput.value`, `dateInput.value` or `state.explicitTimeDate` after mounting. Pool forms add their own date/time listeners (`pool-forms.js:134, 154`) that only refresh pool cards or dismiss warnings. The inline edit date listener (`feed-entry-inline-form.js:361-363`) only updates `state.date` and the paddock list.
- Every caller copies the live input values into state before validating: `pool-forms.js:21`, `check.js:288`, `edit-feed-check.js:370-371`, `feed-entry-inline-form.js:513-514`. None of them leaves `confirm.hidden` wrong or the hint out of sync. **No caller change is needed.**
- Save on a historical form with no committed time is blocked in every caller and shows the thrown message. After this fix that message is `enterTime` when no time is committed.
- Locales: `src/i18n/locales/` holds **only `en.json`**. `manualEntry.explicitTime` `:79`, `timeReadback` `:80` ("Time: {time}"), `confirmTime` `:81`. No `enterTime` yet.
- Tests referencing the prompt: `tests/unit/manual-feed-check-time.test.js:36` asserts "Enter or confirm" right after backdating, when time is `''` → **must change to the new `enterTime` text**. `:38`, `:58` stay valid. `tests/unit/manual-feed-actions.test.js:91` asserts "Enter or confirm" on an **edit** of a saved historical delivery with time 13:01 present → still correct, keep. `tests/unit/polish-batch-809-followups.test.js:139-154` (Confirm shown before confirm, hidden after) stays valid. `tests/unit/feed-pool-zero-unit.test.js:519` optional confirm click stays valid. `tests/unit/oi-0352-app-updates-whats-new.test.js:281` pins the 2026-12-25 release note text; keep that entry unchanged.
- Release notes pins: `oi-0352-app-updates-whats-new.test.js:368-369, 406-441` and `mobile-header-pwa-pr-a.test.js:76-87` pin newest id `2026-12-25`. A new dated entry needs those pins updated (see §5).

No other bug found beyond the two in §1.

## 3. Required change: `src/ui/explicit-observation-time.js`

1. **Honest hint states** in `refresh()`:
   - Historical and `!timeInput.value`: hint `t('manualEntry.enterTime')`; `confirm.hidden = true`. Never say "confirm" when there is no Confirm button.
   - Historical, `timeInput.value` non-empty, `state.explicitTimeDate !== dateInput.value`: hint `t('manualEntry.explicitTime')`; `confirm.hidden = false`; button reads "Confirm time HH:MM".
   - Not historical, or confirmed for this date with a time present: hint `t('manualEntry.timeReadback', { time: timeInput.value || '00:00' })`; `confirm.hidden = true`.
   - Keep the button label line (`:15`) and the Confirm click handler (`:8-11`) as they are. Keep the date `change` clearing of Time on a historical date (`:22`).
2. **`entered()`**: `state.time = timeInput.value; state.explicitTimeDate = timeInput.value ? dateInput.value : null; refresh();`. Clearing the time never marks the date confirmed and never shows "Time: 00:00".
3. **Defensive `blur`** on `timeInput`: if `timeInput.isConnected && timeInput.value && state.explicitTimeDate !== dateInput.value`, set `state.time = timeInput.value; state.explicitTimeDate = dateInput.value; refresh();`. This covers a committed value that arrives without an earlier `input`/`change`. It does nothing while `value === ''`, so it does not by itself fix a Safari uncommitted segment; the honest hint does.
4. **`validateObservationTime(state)`**:
   - `state.date !== getLocalTodayStr() && !state.time` → throw `new Error(t('manualEntry.enterTime'))`.
   - `state.date !== getLocalTodayStr() && state.explicitTimeDate !== state.date` → throw `new Error(t('manualEntry.explicitTime'))`.
   - Keep `localFormTimestamp(state.date, state.time)` after these checks.

Unchanged: a time the user types on a historical date still counts as entered (confirmed by `entered()`), so no Confirm click is needed after typing. Today and future-date rules stay as they are (future dates are still rejected by `pool.future` in pool forms).

## 4. i18n

Add to `src/i18n/locales/en.json` under `manualEntry`, next to `explicitTime`:

`"enterTime": "Enter a time (including AM/PM) for this historical observation."`

`en.json` is the only locale file. Do not change the existing three strings.

## 5. Tests

Update `tests/unit/manual-feed-check-time.test.js:36` to expect the `enterTime` text (and not "confirm").

Add `tests/unit/historical-time-prompt.test.js` (or extend an existing file) covering:
1. New historical check after changing Date: `timeInput.value === ''`, hint is `enterTime` and does not contain "confirm", `confirm.hidden === true`, Save blocked with `enterTime`.
2. Entering a time on that check: hint "Time: HH:MM", `confirm.hidden === true`, Save succeeds.
3. Clearing the time back to `''` on a historical check: `state.explicitTimeDate` is `null`, hint back to `enterTime` (not "Time: 00:00"), `confirm.hidden === true`, Save blocked with `enterTime`.
4. Edit an existing historical check/delivery with a saved time: hint `explicitTime`, `confirm.hidden === false` ("Confirm time HH:MM"), clicking Confirm hides the button and shows "Time: HH:MM", Save succeeds.
5. `blur` with a non-empty `timeInput.value` on a historical date and no prior `input`/`change`: confirms, hint "Time: HH:MM". `blur` with `''` changes nothing.
6. Inheritance: the same states on `renderPoolCheckForm` (new and edit), `renderPoolTransferForm`, and `feed-entry-inline-form.js` add and edit. Legacy `check.js` / `edit-feed-check.js` may be covered through the existing schema-41 fixture in `manual-feed-check-time.test.js`.

Release notes: if a new `2026-12-26` entry is added, update the newest-id pins in `tests/unit/oi-0352-app-updates-whats-new.test.js` and `tests/unit/mobile-header-pwa-pr-a.test.js`, keeping the 2026-12-25 expectations as the prior entry.

Full suite on the box (`/workspace/gtho-test/run-pr.sh`) in UTC and America/New_York, since the logic depends on "today".

## 6. Playwright evidence

`390×844` and `1280×800` desktop:
- New historical **Feed pool check** after backdating: shows "Enter a time (including AM/PM) for this historical observation." and no Confirm time button.
- Edit an existing historical **Feed pool check**: shows "Enter or confirm the time for this historical observation." and a visible "Confirm time HH:MM"; after clicking Confirm, shows "Time: HH:MM" and the button hidden.
- `measurements.json` with `consoleErrors: []`, `pageErrors: []`.

## 7. Docs

- Bundle `session_briefs/HISTORICAL_TIME_PROMPT_FIX_2026-12-26.md` verbatim in the PR.
- `PROJECT_CHANGELOG.md`: one new row at the top of the table (above the 2026-12-25 PR #811 row), same style: `| 2026-12-26 | GTHO Build: **historical feed check and delivery time prompt.** … Client UI, i18n and tests only, no SQL, no migration, `RELEASED_SCHEMA_VERSION` stays 75, no `gtho-mcp` redeploy. Brief `session_briefs/HISTORICAL_TIME_PROMPT_FIX_2026-12-26.md`. | files |`.
- `src/data/release-notes.js`: add a newest entry `{ id: '2026-12-26', date: '2026-12-26', title: … }` with one farmer-facing bullet, e.g. "When you backdate a feed check or hay delivery, the time hint now asks you to enter a time, including AM/PM. Confirm time shows only when there is a time to confirm." No issue numbers, PR numbers, or file paths. Leave the 2026-12-25 entry as is.
- PR body docs block: `Docs: session_briefs/HISTORICAL_TIME_PROMPT_FIX_2026-12-26.md`. No personal emails or secrets.

## 8. Workaround for Tim until this ships

On the backdated form, click into **Time** and set hour, minute and AM/PM again so the browser commits the value (typing over each part works). The hint then changes to "Time: HH:MM" and Save works. Editing a saved historical check still shows **Confirm time** as before.
