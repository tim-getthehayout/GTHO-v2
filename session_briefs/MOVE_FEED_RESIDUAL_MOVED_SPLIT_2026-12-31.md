# Move dialog Feed Transfer: record residual and moved separately

**Headline root cause:** the amount box is **not** disabled and **not** an iOS input fault. In Playwright WebKit with iPhone 13 emulation on live build `47b32231`, the box took a typed `0.85` while "Move to new paddock" was selected. The real limit is the model: each open line has **one** amount box ("Amount remaining at F - 5") plus an **either/or** radio, "Move to new paddock" or "Leave as residual" (`move-wizard.js:726-751`, `:788-803`). Whatever is entered is **all moved** or **all left as residual**. Tim cannot say that part stays as residual and part goes with the animals, and the single label does not say which of the two the number means. If the box is left blank, Save is refused with "Record remaining for every leftover stored-feed line before saving." (`:1067-1072`, `en.json:487`).

**Status:** ready for build on the rulings below. GTHO Design, Thursday Dec 31, 2026.
**Source:** Tim, live app on iPhone, build `47b3223`, Dec 31, 2026, 6:33 PM ET (`t2859u`), relayed by Orchestrator as `ask-jq2x62`. Tim later worked around it himself at about 6:37 PM ET by saving a feed check first and then moving. No workaround is proposed here.
**Base:** live main `47b322314d4d6373ae0dc7d1aebf5017177777db` (`47b32231`), stamp `b2026-12-31.2211-47b3223`. Line numbers refer to this commit. Box tree: `/workspace/gtho-test/sha-47b322314d4d`.
**Branch:** `fix/move-feed-residual-moved-split`, cut from `47b32231`. One PR, docs bundled.
**Scope:** no migration, no `supabase/` change, no production data write, no driver publish. Schema stays 81. No edge-function redeploy (see §8).
**Decisions for Tim:** none pending. His own words settle the blank and over-amount cases (see §4).

## 1. What Tim saw (6:33 PM screenshot)

Moving the cattle event `117f1fb8` off F - 5 (no pasture, open since Dec 23). No separate feed check before opening Move.

- Close & Move: Date Out Dec 31, Time Out 6:27 PM.
- Feed Transfer line "Round bale- Grass → F - 5": **Move to new paddock** selected, **Leave as residual** not selected.
- "In the paddock at the move time: 7.6 Round bales".
- Empty box "Amount remaining at F - 5 (Round bale)".

Tim: it "won't let me enter what's remaining or what to do with it". His model: "it is entirely possible that some remaining feed is residual and some will be moved. Both are not required but at least one for each feed location must tie out to the last values... Perhaps the value should be read only clearly stated for each location and then the residual and move fields are what the user enters, and the difference between prior value - residual- moved = what was eaten since last check and close of the event."

## 2. Reproduction and root cause

### 2.1 Prod state at 6:33 PM (read only, SELECT only)

Cattle event `117f1fb8`, farm `85e05c99-aabd-481d-aea5-86079f1416b8`, feed type "Round bale- Grass" (unit `bale`), location F - 5 `8e4cd0ee`.

- Deliveries to F - 5 on this event: Dec 23 14:18, 4 + 12; Dec 26 13:27 and 13:28, 6 + 1; Dec 29 10:14, 6.
- Checks: Dec 26 12:51 read 4; Dec 29 10:14 read 1.6 (the 6-bale delivery at 10:14 follows it, so 7.6).
- Pool replay (`replayFeedPools`) of the rows as they stood before 6:33 PM: F - 5 = **7.6** at 10:00, 11:00, 18:27 and 18:33 on Dec 31. Matches the screenshot.
- Five group windows were open, so this is a full-event move, not a scoped one.
- Destination: Move always picks a destination. Step 1 offers only **New location** or **Join existing event** (`wizard-shared.js:72`, `:78`). There is no "close to nowhere" in Move. Prod later shows the cattle moved to a new event `626fa93b` on **F - 4**.

### 2.2 What the live build does on iPhone emulation

Fixture: prod rows rebuilt to the 6:33 PM state (rows created at or after 6:33 PM ET removed; the cattle event and its windows reopened). WebKit 26.4, `devices['iPhone 13']`, America/New_York, clock 6:27 PM ET. Evidence: `/workspace/gtho-move-split/shots/webkit-step3.png`, `webkit-typed-move.png`.

- Step 3 matched Tim's screenshot: Move to new paddock selected, "In the paddock at the move time: 7.6 Round bales", empty "Amount remaining at F - 5 (Round bale)", Time Out 18:27.
- The input: `disabled: false`, `readOnly: false`, `pointer-events: auto`, visible, 200×43 px.
- Tap and type `0.85` with **Move to new paddock** selected: the box showed `0.85`.

So the box accepts input. What it cannot do is hold two amounts.

### 2.3 Why the current model cannot express a split

- One input per line: `residualInput` at `move-wizard.js:726-730`. One choice per line: `choice: 'move'` default at `:739`, radios at `:743-751`.
- Label "Amount remaining at {loc}" (`en.json:486`) does not say whether the number is what stays or what goes.
- Save, pool path: the close reading stores the entered amount for the line (`:1204`), whichever radio is chosen. Then `transferWizardPools` (`:247-251`) moves the **same entered amount** only when the choice is `move` (`:1385-1386` new event, `:1419-1420` join).
  - Move + entered X: close reading X, then X carried to the destination. Nothing stays on the source.
  - Residual + entered X: close reading X, no carry. X stays on the source.
  - There is no way to write "R stays and M goes".
- Blank box blocks Save (`:1067-1072`).

### 2.4 Existing fertility credit on Move lines (read only)

`residualCredit` (`src/calcs/primitives/hay-credit.js:53-60`) credits every close-reading item with `remainingQuantity > 0` on a closed event. It does not subtract feed carried away right after the close. On prod, four closes carried feed out and still got a residual credit for the close amount:

| Close | Location | Close reading | Carried out right after |
|---|---|---|---|
| Nov 16 12:02, `eeb2febe` | E - 3 | 2 | 0.5 |
| Apr 7, `61d62f67` | J1 - 2 | 1 | 1 |
| Apr 7, `ea6b504d` | E - 4 | 0.2 | 0.2 |
| Apr 8, `3a47f42d` | J1 - 1 | 0.7 | 0.7 |

So hay that was moved to the next paddock is also counted as residual NPK on the paddock it left. This matters for the split, because the split stores residual + moved on the close reading (R5). Correcting the four past credits is a prod data question, not part of this PR; log it as a follow-up. Any correction needs a verified backup and a Tim card.

## 3. Data model for a split (no migration)

Existing rows can hold a split:

1. **Close reading** (`event_feed_checks.is_close_reading = true` + item `remaining_quantity`). Store **residual + moved**. The pool then drops from "in paddock" to residual + moved, so the drop is the eaten amount: in paddock − residual − moved. DMI and pool replay read this correctly.
2. **Move transfer** (`writePoolTransfer`): `pool_removal` on the source plus `pool_carry` on the destination, quantity = **moved**, stamped just after the close (`afterObservation`). The source pool ends at residual.
3. **Residual left on the source** = close reading − moved. FED-6 feed run rate already defines residual as "close reading less later removals" (`V2_CALCULATION_SPEC.md:640`), so it is right without change.
4. **Fertility residual NPK** must credit residual only, not residual + moved. Change `residualCredit` so a close-reading item credits `remaining − Σ pool_removal rows on the same event, location and feed type that are paired with a pool_carry` (the move transfers written just after the close), not below 0. Residual rows from standalone checks (`isResidualRow`) are unchanged.

No new column or table is needed.

## 4. Rulings (Design)

**R1. Replace the radio with two optional inputs on each open line.** For each open (unsettled) line show:
- the line title, as today ("Round bale- Grass → F - 5");
- read-only: "In the paddock at the move time: 7.6 Round bales";
- input **"Left as residual"** (unit), blank by default;
- input **"Moved to new paddock"** (unit), blank by default;
- live read-only line: **"Eaten since last check: X"** = in paddock − residual − moved, updated on every input;
- the existing "already marked residual" notes (`residualAlreadyLines`).
Remove "Move to new paddock" / "Leave as residual" radios and the "Amount remaining at {loc}" box.

**R2. Defaults are blank** (Design ruling, same as OI-0259 no prefill).

**R3. At least one entry per open line; a blank counts as 0.** Settled by Tim: "Both are not required but at least one for each feed location must tie out." If both are blank, block Save with a text error naming the location: "Enter what was left as residual or moved to the new paddock at F - 5. Enter 0 if none." An explicit 0 is allowed. If one is filled and the other blank, the blank is 0.

**R4. Residual + moved may not exceed the in-paddock amount.** Settled by Tim's formula: eaten must not go below 0. If residual + moved > in paddock, block Save with a text error, with an icon, not color alone: "⚠ Left as residual plus moved (8) is more than the 7.6 in F - 5 at the move time." The live "Eaten" line shows the same error text instead of a negative number. Non-numeric or negative entries are blocked as today.

**R5. Save writes, per open line:**
- close-reading item `remainingQuantity` = residual + moved;
- if moved > 0: one pool transfer of **moved** to the destination feed location, as today;
- if moved = 0: no transfer (no "nothing to carry" block; 0 moved is valid now);
- residual stays on the source paddock and is credited as residual NPK (R6).
Settled lines (#863) stay read-only and write nothing new. Zero lines settled on an earlier day stay hidden.

**R6. Fertility residual credit counts only what stayed.** `residualCredit` subtracts the move transfers that follow the close reading (see §3 item 4). Applies to new and existing rows on read; no data rewrite in this PR.

**R7. Scoped moves.** `scoped-remaining` (some groups stay) keeps today's behavior: no Feed Transfer card, feed stays with the groups that remain. `scoped-last` (last group leaves) uses the split like a full-event move.

**R8. Join existing event.** Same split. Moved goes to the destination event's feed location (`state.feedLocationId`), as today.

**R9. Cross-farm move.** Same split. Moved goes to the destination farm's event and paddock through the same transfer call. Residual stays on the source paddock.

**R10. No destination.** Move always has a destination (new or join), so "Moved to new paddock" is always available in Move. The separate Close Event sheet (`close.js`) has no destination and asks only for remaining, which is residual; leave it unchanged.

**R11. Mass-based units and decimals.** Both inputs use the same conversion as today's box (`enteredRemainingQty`, `poolInputCanonicalValue`, `:222-226`) and `step="any"`, `min="0"`. Compare sums with a small tolerance (1e-8), as the transfer preflight does.

**R12. Keep #863 behavior.** Move time defaults to now; close and start times linked; settled lines read-only; all-settled step deactivated; values survive Back and Next. The Back/Next draft (`:951-955`, `:854-861`) and the review binding (`:974-986`) must keep **both** new inputs.

**R13. Farm Assistant review.** The Move review fields `feed:*` (`move-wizard-entry-fields.js`) carry `{ residual, moved }` instead of `{ choice, residual }`. The assistant opens the same wizard, so it gets the split UI.

**R14. Plausibility preview.** The Save preview (`:903-922`) currently previews only Residual-choice lines. Preview every open line with close reading = residual + moved.

## 5. Files likely touched

- `src/features/events/move-wizard.js` (line rendering, drafts, Back/Next, review binding, Save gates, close reading, transfer)
- `src/features/events/move-wizard-entry-fields.js` (review field shape)
- `src/calcs/primitives/hay-credit.js` (`residualCredit`, R6)
- `src/i18n/locales/en.json` (new labels and errors)
- Tests under `tests/`, including existing Move feed-transfer tests that use the radios
- Not changed: `close.js`, `submove.js`, `pool-ledger.js` (unless a helper is needed), `supabase/`

## 6. Acceptance tests (must fail on `47b32231`)

Run in UTC, America/New_York and Pacific/Kiritimati. Run all `tests/sql` runners too.

1. **Cattle fixture.** Prod event `117f1fb8` as of 6:33 PM Dec 31, move at 18:27, F - 5 = 7.6. Line shows read-only 7.6 and two blank inputs, no radios. Fails on base (radios present).
2. **Split.** Residual 0.5, moved 0.3: eaten shows 6.8. Save writes close reading 0.8, transfer 0.3 to the destination, source pool ends at 0.5.
3. **Residual only.** Residual 0.85, moved blank: close reading 0.85, no transfer, eaten 6.75.
4. **Moved only.** Moved 2, residual blank: close reading 2, transfer 2, source pool ends 0.
5. **All eaten.** Residual 0, moved blank (or both 0): close reading 0, no transfer.
6. **Both blank** blocks Save with the R3 text.
7. **Over amount.** Residual 5, moved 3 against 7.6 blocks Save with the R4 text; live line shows the error, not −0.4.
8. **Negative or non-numeric** blocked.
9. **Decimals** 0.15 and 0.35 stored exactly.
10. **Mass-based unit** converts both inputs through `poolInputCanonicalValue`.
11. **Settled line** stays read-only with no inputs; all-settled step still deactivated.
12. **Back and Next** keep both inputs and the eaten line.
13. **Join existing event** and **cross-farm move** carry only the moved amount.
14. **Scoped-remaining** still hides Feed Transfer; **scoped-last** shows the split.
15. **Fertility.** Close reading 2 with 0.5 carried out credits residual 1.5; close reading 0.7 with 0.7 carried credits 0; residual-only close unchanged; standalone residual rows unchanged.
16. **FED-6 residual** for a split close equals the residual left.
17. **Assistant review** binds `residual` and `moved`.

**Playwright:** WebKit with iPhone 13 emulation, plus Chromium desktop 1280×800 and phone 390×844, light and dark. Capture: open split line blank, split filled with eaten shown, both-blank error, over-amount error, settled line. Errors and states are text with an icon, not color alone (Tim is color-vision impaired). Tap each input and type on WebKit to confirm entry.

## 7. Docs (bundled in the same PR)

- `OPEN_ITEMS.md`: add and close **OI-0366** (confirm the next free number on `main` when branching): "Move Feed Transfer forces leftover feed to be all moved or all residual; record residual and moved separately."
- `PROJECT_CHANGELOG.md`: new row at the top.
- `PROJECT_STATUS.md`: dated Last updated entry with this brief's path.
- `V2_UX_FLOWS.md` §1.5 and §6 Feed Transfer: replace the radio and single amount with the two inputs, eaten line, R3/R4 gates, and the close reading = residual + moved rule.
- `V2_CALCULATION_SPEC.md`: note that fertility residual credit for a close reading excludes feed carried out right after the close.
- Follow-up entry: review the four past closes in §2.4 whose moved hay was credited as residual. Read only; any correction needs a verified backup and a Tim card.
- PR body `## Docs` block naming this brief.

## 8. Edge functions and release

- `gtho-mcp` is read tools only; connector writes are generic table writes and batch moves, not the Move wizard. Farm Assistant opens the same client wizard.
- `residualCredit` / `hay-credit.js` is not imported by `supabase/functions/*` or `src/features/connector/server` (import scan at `47b32231`). `move-wizard.js` is client only.
- **No redeploy. No migration.** Merge needs no Tim card after Design's pinned PASS.

## Open product questions

None.
