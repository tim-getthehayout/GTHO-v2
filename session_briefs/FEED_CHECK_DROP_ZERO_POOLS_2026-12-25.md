# Feed pool check: drop pools already at 0

**Status:** LOCKED / Ready for Build (HOLD until HERD_INTAKE_CPU_PERF and HERD_INTAKE_FIELD_WIRING_FIX merge; one active branch per stream). Locked by GTHO Design, Dec 25, 2026. Not yet handed to Build.
**Branch:** `fix/feed-check-drop-zero-pools`, cut from the `main` tip **after both** `HERD_INTAKE_CPU_PERF` (`fix/herd-intake-cpu-perf`) and `HERD_INTAKE_FIELD_WIRING_FIX` (`fix/herd-intake-field-wiring`) have merged. Do not start before both merges.
**Queue:** `HERD_INTAKE_CPU_PERF` (with Build now) → `HERD_INTAKE_FIELD_WIRING_FIX` → this brief.
**Baseline checked:** canonical `main` `d7748595375706886191ba17701f0749db876823` (clean checkout `/workspace/gtho-test/sha-d77485953757`). Line numbers below are on `d7748595`; match by code if they move.
**Decision:** Tim `t2691u`, Dec 25, 2026, 11:22 AM ET (phone): "I think we should drop bales from a feed check that are at 0. They no longer exist so no need to include".
**Deploy:** client UI only. No schema, migration, SQL, `RELEASED_SCHEMA_VERSION` (`75`) or `TOOL_VERSION` (`16`) change, and no `gtho-mcp` redeploy for this PR. `src/features/connector/` is not touched.
**Investigation:** read-only. Prod was read with `begin read only` SELECTs only; no prod writes.

## 1. What Tim saw (`t2690u`)

Screenshot at 10:57 AM ET on Dec 25, 2026 (before PR #806 went live at 11:03 AM ET; PR #806 changed only the tag text in `describe()`, `pool-forms.js:26`, so the card list is the same on `d7748595`). Sheet title **"Feed pool check"**, Date **Dec 23, 2026**, Time **3:00 PM**:

| Card | Hint | Remaining | Mark as residual |
|---|---|---|---|
| Round bale- Grass → F - 1 | 0.85 Round bales · Blended feed | 0.85 | unchecked |
| Round bale- Grass → F - 5 | 0 Round bales · Blended feed | 0 | **checked** |
| Round bale- Grass → F - 4 | 1 Round bale · Blended feed | 1 | (below fold) |

## 2. Why `t2690u` showed F - 5 at 0 with Mark as residual checked (read-only prod check)

Farm Down East Beef and Lamb (`ef11ee62-b720-4f0c-848a-18e1dd93de30`), event `8ef44a4a-b066-4393-b966-84d20f343592` (open, paddocks F - 1 … F - 5). The other open F event, `117f1fb8-…` (F - 5 only), has no feed checks and is not the one in the screenshot, because the screenshot lists F - 1 and F - 4.

- **Dec 21, 2026, 10:52 AM check** `6277a6a5-26b6-4645-b8d6-660d72c4064a`: F - 1, F - 3, F - 4 and F - 5 all read **0**, and each has a residual row of **0.2 bale** (`pool_removal`, `transfer_id` = that check, destination = same event; 0 `pool_carry` rows for this event's checks, so `isResidualRow` is true). So F - 5 **was marked residual on Dec 21**, not on Dec 23.
- After that: F - 1 got 1 bale on Dec 21 at 10:54 AM; F - 4 got 1 bale on Dec 23 at 2:20 PM. F - 5 and F - 3 got nothing more on this event, so both stayed at 0.
- **Dec 23, 2026, 3:00 PM check** `fe76c863-5f96-4fe4-9a1d-b9ab8a055ae2`, created **Dec 25, 10:56:55 AM ET**: F - 1 = 0.85, F - 3 = 0, F - 4 = 1, F - 5 = 0. **No** entry has `transfer_id` = this check, so this check marked nothing residual. No entries on this event after Dec 23 3:00 PM.

Conclusion:
1. The title "Feed pool check" is the **new** check form (`pool.check`; edit is titled "Edit feed pool observation", `pool.edit`). It is also not the per-item edit dialog, which shows one card. The check was saved at 10:56:55 AM ET, and saving closes the sheet, so the 10:57 screenshot is a **new** Feed pool check opened again and set back to Dec 23, 3:00 PM.
2. On a new check the cards come from `liveFeedPools(event.id, date, time)` (`pool-forms.js:46`), which keeps every pool the event ever had, including emptied ones. At Dec 23 3:00 PM the saved check is included, so F - 5 (and F - 3, below the fold) read 0 and were still listed. That is the behavior Tim wants removed.
3. **Mark as residual is never pre-checked on a new check.** `marked` is `[]` when `check` is null (`pool-forms.js:52`), and the box is `checked:!!residual` (`:65`). Nothing stored says F - 5 was residual on Dec 23. So the checked box was ticked on screen in that session (by Tim, while looking at the 0 pool). It is not a stored state and not a pre-check bug. Saving it with Remaining 0 would have been refused anyway: `pool-ledger.js:95` throws "Remaining must be more than 0 to mark it residual."
4. Side observation, **not in scope**: the screenshot shows "Time: 15:00" (the readback, which means the time counts as confirmed) together with a visible "Confirm time 15:00" button. `.btn-xs { display: inline-block }` (`src/styles/main.css:624-625`; `.btn` itself is `display: block`, `:579-580`) overrides the browser's `[hidden]` rule, so the confirm button stays visible. It does not change the pool list (see §4f). Log as a follow-up only.

## 3. Code facts on `d7748595`

- **New vs edit:** `renderPoolCheckForm(panel, event, operationId, { check, item })` (`pool-forms.js:37`). New check (`check == null`): `pools = liveFeedPools(event.id, clock.date.value, clock.time.value)` (`:46`). Edit (`check` set): `observed = replayFeedPools({ ...input, entries: [], checks: [check] })`, then only the pools on that check, narrowed to one pool when `item` is passed (`:40-45`).
- **Move filter:** `renderPoolTransferForm` `pool-forms.js:88`: `if (pool.q === 0 && pool.m === 0) continue;`. Exact equality, no epsilon. Same predicate as `wasEmpty` / `emptied` in `src/calcs/feed-pools.js:40,54` and `:30`.
- **Dust:** `feed-pools.js:49` snaps `m` with `Math.abs(pool.m) < 1e-8` to exact `q: 0, m: 0`, so replayed pools do not carry dust. Use the exact Move predicate; do not add a new tolerance.
- **Mass / estimate pools:** a mass-based pool stores `q = m`; an emptied pool has `q === 0 && m === 0` and keeps only its display memory. A pool with unknown mass (`m == null`) is not `=== 0`, so it stays listed, same as Move.
- **`refresh()`** (`:74`): on Date `change` and Time `input` (`:78`) it recomputes `liveFeedPools` (new) or `historyBefore` (edit) and updates each existing card's hint and unit. It **never adds or removes cards**, and it does not touch Remaining, the select box or Mark as residual. Cards are built once when the sheet opens.
- **Save payload** (`:81`): `cards.filter(card => card.selected.checked)`. Every listed card starts selected (`:56`).
- **Entry points for a new check** all call `openFeedCheckSheet` → `renderPoolCheckForm(..., {})`: event detail (`events/detail.js:983`), events list (`events/index.js:347`), Field Mode (`field-mode/index.js:228-229`), dashboard (`dashboard/index.js:1655`), and Edit event (`events/edit-feed-check.js:444`). One change in `renderPoolCheckForm` covers all of them.
- **Edit** goes through `openEditFeedCheckDialog` (`events/edit-feed-check.js:329`) with `check` and `item`. Delete shows only when `check && cards.length === 1` (`:84`).
- **Close flows do not use this form.** Close event (`events/close.js:81, 227, 280`), Move wizard Step 3 (`move-wizard.js`), sub-move (`submove.js`) and prior-window offer (`prior-window-offer.js:95`) build their own readings from `liveFeedPools` and call `writePoolCheck` directly. `tests/unit/feed-pool-zero-unit.test.js:338` requires close and sub-move to **list** a zero pool.

## 4. Required behavior

Scope: **new** Feed pool check only (`check == null`). Edit / "Edit feed pool observation" is unchanged.

### 4a. Omit pools already at 0
- On a new check, do not show a pool whose balance **at the chosen Date/Time** is empty: `pool.q === 0 && pool.m === 0`, read from the same `liveFeedPools(event.id, date, time)` result the form already uses. Same predicate as Move (`:88`).
- This covers pools emptied by an earlier check (including a residual-marked check, which reads 0), pools emptied by a move-out, and pools that have no feed yet at that time (for example a delivery comes later).
- A hidden pool is not in the save payload, even though cards start selected.
- mass-based and estimate pools follow the same predicate. No new epsilon.

### 4b. Date / Time changes (`refresh()`)
On a new check, each `refresh()` must also update **which** cards are shown, using the balance at the new Date/Time:
- (a) Pool stocked earlier, emptied later: shown before the emptying, hidden after it.
- (b) Pool emptied earlier, stocked later (delivery or move-in): hidden before, shown after. A pool that was hidden when the sheet opened must appear when the clock moves to a time when it has feed.
- (c) User typed a Remaining, unchecked a card, or ticked Mark as residual, then changed the clock: for a card that stays shown, keep the typed value, the select state and the residual state (as today). For a card that gets hidden, keep its draft while hidden and restore it if the clock brings the card back. A hidden card is never saved.
- A card that appears for the first time is prefilled the same way the form prefills on open (the balance at that time), selected, residual unchecked.
- Existing unit-change behavior in `refresh()` (clear input, "The effective pool unit changed…") stays as is.
- Edit: `refresh()` keeps today's behavior. Do not hide cards on edit.

### 4c. Every pool at 0
If no pool has feed at the chosen Date/Time, show a plain text line in place of the cards: **"No feed pools have hay left at this time."** and disable **Save**. When a clock change brings a pool back, remove the line and enable Save. The text must say it in words; do not rely on color or on the disabled button alone (Tim has trouble telling some colors apart). Use `disabled`, not `hidden`, on Save (see §2 item 4).

### 4d. Entering 0 on a stocked pool stays supported
A pool with feed at the chosen time is shown, and the farmer can type **0** in Remaining to close it out. Typing 0 does not hide the card. Saving 0 works as today.

### 4e. Editing or deleting an existing 0 observation stays supported
Edit of a saved observation (`check` set) lists the pools on that check exactly as today, including a saved **0** row and a residual-marked row (stored as a 0 item plus a residual row; the edit shows the residual quantity). Save and Delete work as today. Do not apply the 0 filter when `check` is set.

### 4f. Mark as residual — no change
Keep Mark as residual exactly as it is. Reasons: once 4a lands, a new check no longer lists a pool already at 0, so the `t2690u` case cannot happen; a stocked pool typed to 0 with residual ticked is already refused with the text "Remaining must be more than 0 to mark it residual."; and on edit a residual row shows the residual quantity, not 0, so disabling by the Remaining value would need extra care for no gain. Tim asked only to omit pools already at 0.

### 4g. Confirm time
The "Confirm time" button only marks the historical time as confirmed (`explicit-observation-time.js:8-11`). It does not change Date/Time and does not call the form's `refresh()`. Changing Date on a historical day clears Time; the list then follows `liveFeedPools` with the empty time, which `rowInstant` reads as noon, the same value the hints already use. No special case needed. Save still requires an entered or confirmed time.

### 4h. Close event and other close flows unaffected
Do not change `liveFeedPools`, `writePoolCheck`, `pool-ledger.js`, `feed-pools.js`, close event, sub-move, Move wizard, prior-window offer, or Move feed pool. Close and sub-move still list zero pools.

## 5. Existing tests that assert the old behavior (update, do not treat as regressions)
In `tests/unit/feed-pool-zero-unit.test.js`:
- `:160-176` "shows an emptied count pool as Round bales…" opens a **new** check and expects the emptied F - 5 card with "0 Round bales". Change to: F - 5 card absent on the new check; keep the F - 1 assertions. Move the emptied-pool unit/label check to the **edit** of that zero observation (edit still shows it).
- `:178-189` "shows an emptied mass pool in the farm weight unit" opens a new check where the only pool is emptied. Change to: new check shows the §4c text and Save disabled; check the "0 lb" / "0 kg" label on the edit of that zero observation.
- `:693-706` "shows an emptied count pool with no tag, and leaves it off Move feed": new check part expects `hintOf(check, F5)` = "0 Round bales". Change to F - 5 absent on the new check; keep the Move assertions.
Other tests that open a new check (`manual-feed-pools`, `oi-0350-feed-event-workflow`, `feed-check-*`, `manual-feed-check-time`, chart refresh, unit labels) use stocked pools; run the full suite to confirm.

## 6. Acceptance criteria
1. New Feed pool check lists only pools with feed at the chosen Date/Time (`!(q === 0 && m === 0)`). Pools at 0 are not shown and not saved.
2. Changing Date or Time on a new check adds and removes cards per §4b, keeping drafts as described.
3. When every pool is at 0, the text "No feed pools have hay left at this time." is shown and Save is disabled.
4. Typing 0 on a shown stocked pool and saving still records 0.
5. Editing and deleting a saved 0 observation, and editing a residual-marked observation, work as today and still show the row.
6. Close event, sub-move, Move wizard, prior-window offer and Move feed pool behave as today.
7. Mark as residual unchanged.
8. From every entry point in §3 the new check behaves the same.
9. No change under `src/features/connector/`, `supabase/`, `RELEASED_SCHEMA_VERSION`, `TOOL_VERSION`.

## 7. Tests and evidence
- **Unit (new file, e.g. `tests/unit/feed-check-drop-zero-pools.test.js`):**
  - new check hides a pool emptied by an earlier check, including one emptied by a residual-marked check; stocked pools shown;
  - pool with a later delivery is hidden before the delivery and shown after;
  - clock change (a) stocked → emptied hides the card; (b) emptied → stocked shows it, prefilled;
  - clock change (c) typed Remaining / unchecked / residual kept on a card that stays; draft restored when a hidden card returns; hidden card not in saved items;
  - all pools at 0 → text shown, Save disabled; clock change back → text gone, Save enabled;
  - type 0 on a stocked pool and save → 0 item stored;
  - edit a saved 0 observation: row shown, save and delete work; edit a residual-marked observation: residual quantity shown, box checked;
  - mass-based emptied pool hidden on new check; imperial and metric;
  - close event still lists a zero pool (existing test `:338` stays green).
- **Full suite** on the box in UTC and America/New_York (Orchestrator's `/workspace/gtho-test/run-pr.sh`).
- **Playwright at 390×844** (evidence only, not CI): fixture shaped like `t2690u` (F - 1 stocked, F - 5 emptied, F - 4 stocked, F - 3 emptied): new check shows only F - 1 and F - 4; clock moved to a time before F - 5 was emptied shows F - 5; all pools at 0 shows the text and disabled Save; edit of the saved F - 5 zero observation shows the row. Include `measurements.json` with console/page errors. Use fixture data only; no real personal emails in screenshots or files.

## 8. Non-goals
- No change to residual rules, Move feed pool, close flows, replay, or ledger validation.
- No fix for the always-visible "Confirm time" button (§2 item 4); follow-up only.
- `OI-0221` / `stored-feed-budget.js` excluded.
- No schema, migration, SQL or `gtho-mcp` redeploy.

## 9. `## Docs` block for the PR
```
## Docs
Docs: Design brief session_briefs/FEED_CHECK_DROP_ZERO_POOLS_2026-12-25.md (Tim t2691u: new Feed pool check omits pools already at 0 at the chosen time; clock changes re-evaluate; empty-state text; edit/delete of saved 0 observations and close flows unchanged) + PROJECT_CHANGELOG.md top row. Farmer-visible: add a plain-language highlight to src/data/release-notes.js for the ship date.
```
Build bundles the brief into the code PR as `session_briefs/FEED_CHECK_DROP_ZERO_POOLS_2026-12-25.md`.

## 10. Open questions
None. No Tim decision needed.
