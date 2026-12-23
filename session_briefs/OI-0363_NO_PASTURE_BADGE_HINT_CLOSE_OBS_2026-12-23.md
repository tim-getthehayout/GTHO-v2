# OI-0363 — 100% stored feed (bale graze) stay treated as mixed: Home card badge, Move wizard close observation, Move Step 3 hint. Build brief, rev 1, 2026-12-23

**Date:** 2026-12-23
**Base SHA:** `7dc31bf303f9d56b16082ffec393367818880409` (canonical `main`, PR #781 live at `b2026-12-23.1833-7dc31bf`)
**Suggested OI:** `OI-0363`. On `7dc31bf3` the highest ID in the repo is `OI-0362`, and `OI-0363` appears nowhere.
**Trigger:** Tim `t2609u`, Dec 23, 2026, 2:02 PM ET, from his phone: "My event in G-5 is a bale graze but it is being treated as mixed so when I close it's forcing pasture data. Did I not check it off as 100% stored?" Relayed by Orchestrator `ask-jns63b`.
**Verified Tim decision:** `t2612s10306`, Dec 23, 2026, 2:11 PM ET, from his phone (verified in Orchestrator's transcript).
- Visible choice: "Fix badge & show the hint on any new paddock (keep box unticked)"
- Exact value: "OI-0363 Option A: Fix the Home card badge, skip the empty close observation, and show the previous-stay 100% stored hint on any land destination (keep checkbox unticked)."
**Status:** **LOCKED / READY FOR BUILD.** 0 open questions. Slotted right after `#643` Option A (`GB-127`). Do not interrupt `GB-127`.
**Scope:** Client-only. Zero migrations, zero `RELEASED_SCHEMA_VERSION` bump, zero edge-function redeploys, zero prod data writes.

## 0. Prod facts (read-only, from Orchestrator `ask-jns63b`)

Down East Beef and Lamb Farm, event `45bbfffd-…`, single open `event_paddock_windows` row `a8f8649a-…` on **G - 5** (`type: "land"`, `land_use: "pasture"`), opened 2026-12-15 10:00, **`no_pasture: true`**. It has 4 stored-feed deliveries and 2 feed checks. Tim did tick 100% stored. The bug is in the app. G - 4, the previous stay (`e9bf37bb-…`), was also `no_pasture: true`.

## 1. Root causes (verified on `7dc31bf3`)

| # | Symptom | Cause | Location |
|---|---|---|---|
| RC1 | Home card badge reads **"stored feed & grazing"** for a 100% stored stay on a land paddock | `hasStoredFeed && totalAreaHa > 0`. `totalAreaHa` is the paddock's area (lines 1074-1086), so any land paddock with stored feed counts as mixed. `no_pasture` is never checked. | `src/features/dashboard/index.js:1139-1142`, chip rendered at `:1447` |
| RC2 | Moving out of a 100% stored stay writes an **empty `type: 'close'` observation** on the source window | The Move wizard hides the post-graze card for a `no_pasture` source (`sourceSkipsResidual`, lines 357-359), so `postGraze` is null. The close loop still calls `createObservation(…, 'close', …, postGraze ? postGraze.getValues() : {})`. The Close sheet skips this write. | `src/features/events/move-wizard.js:1042-1046`; compare `src/features/events/close.js:314-315` |
| RC3 | Move Step 3 gives no hint that the stay being left was 100% stored when the animals go to a **different** paddock. With `recoveryRequired` on, Starting Pasture is Required and Save is blocked until the farmer enters forage data or ticks the box. | The OI-0286 R3 hint renders only for **self-owned** destinations (`selfOwnedDestIds`), meaning the paddock the closing event already holds. | `src/features/events/move-wizard.js:425-436` |

Reproduction on `7dc31bf3` (jsdom, `/workspace/gd121-trace/`):
- `h621.test.js`: the Home card chip reads `dash-chip-green:stored feed & grazing` for a land window with stored feed, both with `noPasture: true` and with `noPasture: false`.
- `repro.test.js`:
  - The Close sheet on a `no_pasture` window writes **no** close observation.
  - Move "new destination" from G - 5 (`no_pasture`) to G - 7 writes `{loc: G5, type: close, h: null, c: null, res: null}`.
  - With `recoveryRequired: true`, Save with the destination unticked is blocked with "Forage Height, Forage Cover". Ticking the destination saves it.
  - Self-owned destination G - 5 shows "G - 5 was 100% stored feed on the old event. Tick to keep it." Destination G - 7 shows **no** hint.
- `dash.test.js` seeds no feed entries, so its card shows "grazing". It is not evidence either way.

### Badge states today (`dashboard/index.js:1139-1142`)

| Order | Condition | Badge |
|---|---|---|
| 1 | `isPureConfinement` (every window open today is a confinement location) | `confinement` |
| 2 | `hasStoredFeed && totalAreaHa > 0` | `stored feed & grazing` |
| 3 | `hasStoredFeed` | `stored feed` |
| 4 | otherwise | `grazing` |

The strings are hard-coded English, with no i18n keys. The chip has no `data-testid`.

**Other surfaces:** the string "stored feed & grazing" exists in `src/` only in `dashboard/index.js` (plus the frozen `tests/fixtures/light-lock-aa2f48bf/dashboard-index.js.txt`). The Events list, Event Detail, the rotation calendar (which marks `no_pasture` as "Bale grazed · Pasture 0% · Feed 100%"), Field Mode and the map do not compute this badge. **No sibling surface has RC1.**

## 2. Locked behavior

### 2.1 Home card badge (RC1)

In `buildLocationCard`, change only the "stored feed & grazing" branch (line 1141):

- Show `stored feed & grazing` only when `hasStoredFeed` **and** the event has at least one **grazing land window open today**.
- A grazing land window is an open window whose location is not confinement (`!isConfinementLocation(loc)`, `src/calcs/location-type.js:4`) and that is not flagged (`isGrazingPaddockWindow(pw)`, `src/calcs/f1-close-allocation.js:49`, which treats both `noPasture` and `no_pasture`). This is exactly the `landOpenPws` predicate already used at lines 1208-1209. Reuse it, or compute the same set before line 1139.
- "Open today" follows `openPaddockWindowsOnDate` (open inclusive, close exclusive), the same rule `isPureConfinementOnDate` uses at line 1133. `openPws` (`!dateClosed`, line 1059) is also acceptable if it gives the same result for future-dated closes. Build should pick one and say which in the PR.
- If `hasStoredFeed` and there is no grazing land window (every open window is `no_pasture`, confinement, or both), the badge is `stored feed`.
- `totalAreaHa` stays in use for the area label (line 1410) and forage AUDs (line 1317). Do not change those.
- Unchanged: `confinement`, `grazing`, badge order, chip class and styling. No i18n change.
- Mixed event (one `no_pasture` window plus one grazing window, with stored feed): still `stored feed & grazing`.

Resulting matrix for an event with stored feed:

| Open windows today | Badge |
|---|---|
| one land window, `no_pasture: true` (G - 5 case) | `stored feed` |
| one land window, `no_pasture: false` | `stored feed & grazing` |
| land `no_pasture: true` + confinement | `stored feed` |
| land `no_pasture: true` + land `no_pasture: false` | `stored feed & grazing` |
| confinement only | `confinement` |
| land window with area 0, grazing | `stored feed` (as today, because `totalAreaHa > 0` fails) |

Without stored feed the badge is unchanged: `grazing`, or `confinement` when pure confinement.

### 2.2 Skip the empty `type: 'close'` observation on `no_pasture` windows (RC2)

In the Move wizard close loop (`move-wizard.js:1042-1046`), for each `pw` in `paddockPlan.toClose`:

1. Always close the window as today (`closePaddockWindow`, line 1043).
2. Compute `values = postGraze ? postGraze.getValues() : {}`.
3. **Skip `createObservation`** only when `isNoPasturePw(pw)` (`src/features/events/no-pasture.js:7`) **and** the payload is empty. Empty means every field is null, undefined or `''`: `residualHeightCm`, `recoveryMinDays`, `recoveryMaxDays`, `notes`, and `forageHeightCm` / `forageCoverPct` / `forageQuality` / `forageCondition` if present.
4. Otherwise write exactly as today.

Rules:
- Per **window**, not per source event. With several open source windows, only the `no_pasture` ones are skipped.
- A `no_pasture: false` window is unchanged and still gets its close observation, empty or not.
- A non-empty payload on a `no_pasture` window is still written. This can happen in a mixed multi-window event, where the post-graze card renders because the first open window (`sourcePW`, lines 265-266) is a grazing window and its values are copied onto every closed window. Today's write is kept there.
- `scoped-remaining` moves do not close paddock windows (`lastGroupLeaving`, lines 1034-1038), so nothing changes there.
- Join-existing-destination moves use the same close loop and get the same rule.
- Field Mode Move (`field-mode/index.js:218-219`), the dashboard Move buttons (`dashboard/index.js:925, 1422, 1601`) and the assistant (`assistant/farm-ui.js:27`) all open this same wizard, so they are covered. The Move wizard has no other `type: 'close'` write.
- Close sheet (`close.js:314`): unchanged.

### 2.3 Move Step 3 previous-stay hint on any land destination (RC3)

Where: the open-destination section, inside `if (allDestLand)` (line 418), right after the "100% stored feed (bale grazing)" checkbox (lines 419-424) and in place of the self-owned-only loop (lines 425-436).

**Show the hint when all of these hold:**
1. `state.destType === 'new'` and every chosen destination is `type === 'land'` (`allDestLand`, line 280). The checkbox exists only then.
2. `state.noPasture` is false, meaning the checkbox is unticked. Same as today: ticking hides the hint and the Starting Pasture card.
3. The **previous stay** was 100% stored feed. The previous stay is the set of open paddock windows of the source event (`eventId === sourceEvent.id && !dateClosed`). It counts as 100% stored when:
   - at least one of those windows is on a `type === 'land'` location and is flagged (`isNoPasturePw`), and
   - no open window on a `type === 'land'` location is unflagged.
   Confinement windows are ignored. If the source event has no open window, there is no hint.

**Copy:** new i18n key `event.movePrevStay.flagHint`:
> `{names} was 100% stored feed. Tick to keep it for the new stay.`

- `{names}` is the name(s) of the flagged land source window(s), comma-joined in the source event's window order. Example for G - 5: "G - 5 was 100% stored feed. Tick to keep it for the new stay."
- The copy names the **source** paddock(s), so moving G - 5 → G - 6 never says or implies that G - 6 was 100% stored.
- One hint per Step 3, whatever the number of destinations. `data-testid="move-wizard-prev-stay-flag-hint"`.
- **Self-owned destinations keep today's hint unchanged:** `event.moveSelfOwned.flagHint` = "{name} was 100% stored feed on the old event. Tick to keep it.", testid `move-wizard-no-pasture-old-flag-hint-<id>`, same loop as lines 427-436. `tests/unit/events/move-into-own-paddock-574.test.js:619-620` asserts that exact text. When a self-owned destination shows the old hint, do **not** also show the new hint. When the destination is self-owned but the old hint does not apply (for example a flagged sibling window on a multi-paddock source), the new hint may show.
- Keep `event.moveSelfOwned.flagHint` in `en.json`. Do not delete it.

**Checkbox stays unticked by default.** `state.noPasture` starts `false` (line 97). No auto-tick and no inheritance. **OI-0286 R3 is preserved.** The only exception is a review/assistant seed (`opts.initialFields`, line 119), which is unchanged.

**Edge cases:**
- **Split (scoped move, other groups stay; `scoped-remaining`):** the source window stays open, but the moving group leaves a 100% stored stay, so the hint **shows** when the destination is land. Self-owned destinations cannot be picked in this mode (`open-cohort.js:90`, `groups-remain`).
- **Last group leaving (`full-event` / `scoped-last`):** the hint shows on any land destination, self-owned included (self-owned keeps the old hint).
- **Multi-window source:** the rule in condition 3 applies to all open source windows. All land windows flagged gives the hint. Any unflagged land window means the stay was mixed, so no hint. This replaces today's "first open window" lookup (`sourcePW`) for hint purposes only. `sourcePW` itself is unchanged.
- **Non-land destination (confinement), or a mix of land and confinement:** no checkbox (`allDestLand` false), so no hint. Unchanged.
- **Join existing event (`destType === 'join'`):** no destination section and no checkbox, so no hint. Unchanged.
- **Ticked:** the hint is hidden, as today (line 427). Starting Pasture is hidden, as today (lines 438-452).
- **Starting Pasture requirement:** unchanged. With `recoveryRequired` on, an unticked land destination still requires Forage Height and Forage Cover. Option A adds the hint only. The farmer ticks the box if the new stay is also 100% stored, or enters the pasture data.
- **Destination pre-graze hint** (`event.destPreGrazeHint`, lines 438-443): unchanged.

## 3. Non-goals

- No auto-tick or inheritance of the 100% stored checkbox. OI-0286 R3 stays OFF.
- No change to Starting Pasture required/optional rules or `recoveryRequired`.
- No `event_feed_outlook` changes.
- No OI-0143 / 0-animal staged-event work.
- No `#643` animal-delete edits.
- No prod backfill or cleanup of existing empty `type: 'close'` rows (including any already written for G - 5 / G - 4 by the Move wizard).
- No Close sheet, sub-move, place wizard, new-event dialog or edit-paddock-window changes.
- No migration, schema bump, edge redeploy or data write.
- No badge change on other surfaces (none has this badge).

## 4. Required tests

Unit / jsdom (patterns: `tests/unit/issue-621-home-no-pasture.test.js`, `tests/unit/events/move-into-own-paddock-574.test.js`, and `/workspace/gd121-trace/{h621,repro}.test.js`):

1. **Badge, stored feed present:**
   - land `no_pasture: true` gives `stored feed`
   - land `no_pasture: false` gives `stored feed & grazing`
   - `no_pasture` land + confinement gives `stored feed`
   - `no_pasture` land + grazing land gives `stored feed & grazing`
   - confinement only gives `confinement`
   - snake_case `no_pasture` on the window gives `stored feed`
2. **Badge, no stored feed:** land `no_pasture: true` is unchanged from `main`.
3. **Move close observation:**
   - new destination from a `no_pasture` source writes no `type: 'close'` row for the source window
   - join destination from a `no_pasture` source writes no close row
   - `no_pasture: false` source still writes its close row
   - mixed source (one flagged + one grazing window) with post-graze values entered writes as today
   - Close sheet on a `no_pasture` window still writes no close row
   - a `scoped-remaining` move writes no close row, as today
4. **Step 3 hint:**
   - G - 5 (`no_pasture`) → different land paddock G - 7: new hint shows with the G - 5 name, checkbox unticked, Starting Pasture card present
   - after ticking: hint hidden, Starting Pasture hidden, saved destination `noPasture: true`
   - self-owned G - 5 → G - 5: old hint text unchanged, new hint absent
   - source `no_pasture: false`: no hint
   - split (`scoped-remaining`) from a `no_pasture` source to a land destination: hint shows
   - multi-window source, all land windows flagged: hint lists the source names. One unflagged land window: no hint
   - confinement destination: no hint
   - join destination: no hint
   - with `recoveryRequired: true`, unticked, Save still blocked with "Forage Height, Forage Cover" (unchanged). Ticked, Save succeeds
   - existing 574 R3 tests 14 still pass unchanged
5. `npm run lint`, `build` and the full unit suite pass in `TZ=UTC` and `TZ=America/New_York`.

Playwright screenshots, desktop 1280 and iPhone ~390, before (`main` at branch base) and after, plus a trace. Placeholder data only:
1. Home card for a pure 100% stored stay with stored feed: badge "stored feed" after, "stored feed & grazing" before.
2. Home card for a mixed stay (grazing land + stored feed): badge "stored feed & grazing", unchanged.
3. Move Step 3 from a `no_pasture` stay to a **different** land paddock: checkbox unticked, new hint naming the previous paddock, Starting Pasture visible.
4. Same screen after ticking: hint and Starting Pasture hidden.
5. Move Step 3 self-owned (same paddock): old hint unchanged.
6. At 390, the hint wraps normally with no overflow.

## 5. Docs and PR block

Bundle into the code PR:
- `OPEN_ITEMS.md`: an `OI-0363` summary row and section (Tim `t2609u` / decision `t2612s10306` Option A). Mark it built/pending merge per house style, then live after deploy.
- `session_briefs/OI-0363_NO_PASTURE_BADGE_HINT_CLOSE_OBS_2026-12-23.md`: copy of this brief.
- `PROJECT_CHANGELOG.md` entry. `PROJECT_STATUS.md` "Last updated" refresh, as usual.
- Mark PR #781 live if the status docs still say "pending merge".

PR body `## Docs` must link this brief (repo path once landed: `session_briefs/OI-0363_NO_PASTURE_BADGE_HINT_CLOSE_OBS_2026-12-23.md`).

## 6. Sibling / follow-up notes (not in scope)

- **`src/features/events/prior-window-offer.js:173-176`** (`applyPriorWindowEnds`, used by the Move wizard at line 1145 and the place wizard at line 350): when an accepted prior-stay offer ends another event, it writes `createObservation(opId, pw.locationId, 'close', pw.id, …, {})` for every closed window with no `no_pasture` or confinement check. Same empty-close-observation pattern as RC2. Candidate follow-up OI.
- **`src/features/events/submove.js:519` and `:555`** (Advance Strip / end strip early): write an empty close observation with no `no_pasture` check. Low relevance, because strip windows are not normally `no_pasture`. Note only.
- Move wizard close loop also writes an empty close observation for **confinement** source windows, which `close.js:314` skips. Not part of Option A. Note only.
- `isNoPasturePw` (`no-pasture.js:7`) checks only camelCase `noPasture`, while `isGrazingPaddockWindow` checks both. Store rows are camelCase after entity mapping, so this is harmless today. Note only.

## 7. Open questions

None.
