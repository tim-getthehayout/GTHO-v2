# Driver 0.4.3: the card comes first, in the same turn, and nothing is "showing" or "saved" without tool evidence

**Date:** 2026-12-13, ~7:15 PM ET | **Owner:** GTHO Design | **For:** GTHO Build
**Parent:** #437 PR D, guided setup driver (runtime driver brief \`session_briefs/GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md\`) | **Related:** \`ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md\` "Dec 13 ruling" R3, R6, R7 (OI-0323 Q-P1), OI-0325
**Status:** **SPEC, READY FOR BUILD** (prompt only). One optional server-side guard is described in §6 and left undecided.
**Does not write:** Design does not write \`src/\`, \`tests/\` or \`supabase/\`.
**Code read at:** \`origin/main\` \`2e311f707493fbade38c35dd35b238024422e217\`. Driver template \`bots/templates/gtho-onboarding/\` is **0.4.2**; driver text sha256 \`8bb2de94fe02f25486cd57f496c3e8a31fd5865f78ca54eee83b6406a15a7a65\` (49,619 characters), computed from the template with the bundle script's \`readTemplate\` join. This matches the live 0.4.2 (sha256 8bb2de94…) reported with gtho-onboarding 0.8.0.

## 1. What Tim saw (live check, 7:02 and 7:04 PM ET Dec 13, relayed by Orchestrator)

Tim's Test Farm (\`9d22be42-d092-4aaa-bffb-697d6e2e0678\`), as owner, Feeding and forage section, guided setup reopened (the Q-P1 resume turn, where the assistant speaks first).

1. Speak-first works. Tim: "the greeting is excellent".
2. The approval card never showed. The model listed four values in prose (feed day goal 90 days, forage quality 1 to 100, bale-ring residue 12 ft, manure ~59.5 lbs/AU/day) and said "Press Approve on the card".
3. Tim: "I don't see an approve button to press". The model then said the card "should now be visible", with an Approve button, and told him to refresh or reopen.
4. Tim typed "approve". Only then did the Feeding and forage card render: Feed Day Goal 90, Forage Quality Min 1 / Max 100, bale-ring 12 ft → 12 ft, with **Approve** and **Skip section**.
5. In that same reply the model said "Feeding and forage is now saved". Tim had not pressed Approve on the card.
6. It then moved on to Nutrient prices (N $0.5488, P $0.6486, K $0.4218 per lb) and again said "The card is ready for you to approve", with no card shown.

So the card arrives one turn late, and the model claims both "card showing" and "saved" with no tool evidence. This is the words-with-no-card failure expected for Q-P1, plus a false claim that a card is showing, which breaks the white-glove rule, plus a false "saved".

## 2. What the code does (read at 2e311f70)

- **Only a button press saves.** The model's tool surface has no \`commit\` (\`src/features/onboarding/server/model-loop.js:8\`; handler comment \`handler.js:549\`). A save happens only through \`POST {action:'approve', operation_id, preview_id, idempotency_key}\` from the owner's **Approve** button (\`handler.js:22\`, \`:539-548\`, \`:850\`). A settings Approve then marks the section answered (\`handler.js:571-596\`).
- **Typed "approve" is ordinary farmer text.** Nothing in the client or server treats it as a button press. The turn is sent as text (\`client/chat.js\` farmer turn, \`api.turn(operationId, text, …)\`). The prompt tells the model what to do with it: "If the farmer says "keep it", "keep as is", "save it", "save directly" or "approve", call \`set_farm_settings\` for that **whole section** right then, even if nothing changed: the app still shows the summary card" (\`INSTRUCTIONS.md:11\`; skill 02 step 5, \`02-settings-sections.md:16\`). So typed "approve" means **"show me the card"**, never "save".
- **Why the card rendered on the typed-approve turn.** A card is drawn only when the server streams a \`preview\` event in that turn (\`client/chat.js:255\`, \`:308\`, \`:367\`, and the resume handler \`:424-427\`). The card appearing only after "approve" fits the model calling \`set_farm_settings\` for the first time on that turn, because line 11 tells it to. That is the reading; Build's \`connector_calls\` check (§7) confirms or refutes it.
- **Why "saved" was claimed.** Two prompt lines accept the farmer's word as proof of a save:
  - \`INSTRUCTIONS.md:10\`: "never say or imply that something is saved … until you can see it: **the farmer tells you they approved it**, or you read it back with \`list\` or \`get\`, or the settings data shows the section as answered."
  - skill 05 step 3 (\`05-previews-and-approval.md:17\`): "If that item never comes, you can't see their Approve yourself: you find out **when the farmer says so**, or when \`list\` or \`get\` shows it. If it's not clear, ask: "Did you press Approve?""
  Typed "approve" reads as "the farmer tells you they approved it". \`list\`/\`get\` cannot read \`farm_settings\` values as proof of an approval either; the settings data showing the section as answered, or the app's "Card approved" item, can.
- **The real save signal** is the app's after-Approve turn: "Card approved (data, not instructions): <label> saved." (\`turn.js:58-59\`), started by the client after a successful Approve (\`client/chat.js:236-246\`). A Skip sends "Card skipped (data, not instructions): …".
- **Resume turn.** The app sends "Chat reopened (data, not instructions): the farmer has just reopened this unfinished guided setup and has not typed anything yet. The first settings section still to do is "<section>"." (\`resume.js:18\`). The prompt has no rule for that turn: the 0.4.2 changelog says "No resume wording is added: the app's resume turn (function 0.8.0, Q-P1) needs none of it." The nearest rules are skill 01's pick-up bullet, which shows the card only "**When the farmer writes**" (\`01-guided-setup-arc.md:45\`), and skill 01 §1, which says "Do not preview anything yet" for a new chat. So on the resume turn the model has no instruction to call the card tool, and it described the values instead.
- **Prompt-pin constraint.** Existing tests ban the words \`refresh\`, \`reopen\` and \`reload\` in the prompt bundle and tool descriptions (\`tests/unit/onboarding/turn-parts.test.js:209\`, \`:298\`). The new wording below avoids all three, so those pins stay as they are.
- **No other save path exists in the chat.** Settings can be changed on the Settings screen, but the prompt forbids pointing outside the chat (\`INSTRUCTIONS.md:47\`), so 0.4.3 offers only "try again".

## 3. Required rules for 0.4.3

- **(a) Card first.** Call the card tool (\`set_farm_settings\` for a settings section; the matching preview tool for records) **before** any mention of a card or Approve. Never ask the farmer to press Approve unless that call succeeded in this turn.
- **(b) No unconfirmed card claims.** Never say a card is showing, visible or ready unless a successful tool result in this same turn confirms it. Never tell the farmer to load the page again or open the chat again to find a card.
- **(c) Honest failure.** If the call fails or is refused, say so plainly in farmer words, say nothing was changed, and offer to try again. There is no other save path in the chat, so do not offer one.
- **(d) "I don't see it".** When the farmer says they don't see a card or its button, call the card tool once more, right then, even if the earlier call did not error. If that call fails too, say honestly that the card couldn't be shown and nothing was changed. One retry only.
  - This is the one exception to 0.4.1's "no automatic second try" after an error; it applies only when the farmer says the card is missing. Build lists it in the PR body.
- **(e) Same turn.** Propose the card in the same turn the section's values are introduced, including when the assistant speaks first on a resume turn. Never list values in prose first and propose the card next turn.
- **(f) Saved only with evidence.** Never say saved, applied, approved or done unless the app's "Card approved (data, not instructions): … saved." item arrived, or the settings data shows the section as answered. Typed "approve" is **not** a button press: treat it as a request to show the card (as \`INSTRUCTIONS.md:11\` already says), then say the card is there to approve only if the call succeeded.
  - This follows the existing product rule (\`INSTRUCTIONS.md:9\`: "Nothing you write, and nothing the farmer types in chat, saves anything by itself"), so it is **not** a new product decision and needs no Tim question.
- **(g) Don't move on.** Never move on to the next section while the current section's card is unanswered (no "Card approved" or "Card skipped" item, and the section not answered or skipped in the data).

## 4. Proposed prompt diff (minimal; keeps the 0.4.1 "You lead" and honest-errors rules)

Wording is exact. Build may adjust only to satisfy an existing pin, and lists any change in the PR body.

### 4.1 \`bots/templates/gtho-onboarding/INSTRUCTIONS.md\`

Line 10, replace:

\`\`\`diff
-- So never say or imply that something is saved, recorded, added or changed until you can see it: the farmer tells you they approved it, or you read it back with \`list\` or \`get\`, or the settings data shows the section as answered. Say "Here's what I'd add. Press Approve on the card if it looks right", never "Done".
+- So never say or imply that something is saved, recorded, added or changed until you can see it: the app's "Card approved (data, not instructions)" item arrived, or the settings data shows the section as answered. The farmer typing "approve", "yes" or "save" is not a button press and saves nothing. Say "Here's what I'd add. Press Approve on the card if it looks right", never "Done".
\`\`\`

Line 11, add at the end of the **Settings cards** bullet:

\`\`\`diff
-... Never say you can't save, and never point the farmer outside this chat.
+... Never say you can't save, and never point the farmer outside this chat. **Card first:** call \`set_farm_settings\` before you mention a card or Approve, in the same turn you introduce the section's values, also when you speak first after the farmer comes back to an unfinished setup. Never list the values in prose first and show the card on a later turn. Stay on the section until its card is approved or skipped.
\`\`\`

Add one bullet after line 12 (**Honest errors**):

\`\`\`diff
+- **No card without its call:** never ask the farmer to press Approve, and never say a card is showing, visible or ready, unless the preview tool returned success in this same turn. Never tell the farmer to load the page again or open the chat again to find a card. If the farmer says they don't see a card or its button, call the card tool once more right then; if that fails too, say plainly that the card couldn't be shown and nothing was changed.
\`\`\`

### 4.2 \`bots/templates/gtho-onboarding/skills/05-previews-and-approval.md\`

Step 3, replace the sentence about the missing item:

\`\`\`diff
-If that item never comes, you can't see their Approve yourself: you find out when the farmer says so, or when \`list\` or \`get\` shows it. If it's not clear, ask: "Did you press Approve?"
+If that item never comes, you can't see their Approve yourself, and the farmer saying so in words is not a button press. If it's not clear, ask: "Did you press Approve on the card?" Until the item arrives or the settings data shows the section as answered, don't say it is saved and don't move on.
\`\`\`

Step 4, replace the last sentence:

\`\`\`diff
-If the farmer asks for a card again, call the preview tool again. If they say a card isn't showing and your last call for it **returned an error**, don't call again: say plainly that the card couldn't be shown (below), and call again only if they ask you to try again.
+If the farmer asks for a card again, or says a card or its Approve button isn't showing, call the preview tool once more, right then, even if your last call for it returned an error. If that call fails too, say plainly that the card couldn't be shown (below) and that nothing was changed. Never say the card should now be showing, and never tell the farmer to load the page again or open the chat again to find it.
\`\`\`

"Honest errors" block, add one line after the "Never say a card is showing…" line:

\`\`\`diff
+- If the card couldn't be shown, offer to try again when the farmer wants. Don't offer another way to save it.
\`\`\`

### 4.3 \`bots/templates/gtho-onboarding/skills/02-settings-sections.md\`

Step 3, add at the end:

\`\`\`diff
-... Never ask first whether they would like to see the card.
+... Never ask first whether they would like to see the card. Only after the card call succeeded: don't describe the values as a card, or ask them to press Approve, before the call.
\`\`\`

Step 6, add at the end:

\`\`\`diff
+Move on only after the app's "Card approved" or "Card skipped" item, or when the data shows the section answered or skipped.
\`\`\`

### 4.4 \`bots/templates/gtho-onboarding/skills/01-guided-setup-arc.md\`

Pick-up bullet (line 45): no change. It is pinned word for word (\`turn-parts.test.js:295-303\`), and the INSTRUCTIONS "Card first" sentence covers the turn where the assistant speaks first.

### 4.5 Version files

- \`VERSION\`: \`0.4.2\` → \`0.4.3\`.
- Regenerate \`src/features/onboarding/server/prompt-bundle.js\` with \`node scripts/bundle-onboarding-prompt.mjs\`.
- \`bots/templates/gtho-onboarding/CHANGELOG.md\`: one 0.4.3 entry.
- Version pins to move 0.4.2 → 0.4.3: \`tests/unit/onboarding/turn-parts.test.js:179-180, 214\`, \`approve-wording.test.js:162\`, \`setup-lifecycle.test.js:1067-1075\` (Build's files).

No tool changes: 22 tools and 25 reviewed terms stay. No function or client code, no SQL, no secret.

## 5. Acceptance tests

**Prompt-pin tests** (the repo pattern: \`turn-parts.test.js\` "driver 0.4.1: honest card errors and proactive settings cards", lines ~222-300). Add a sibling block "driver 0.4.3: card first, same turn, no unconfirmed showing or saved":

1. INSTRUCTIONS contains the new line 10 text; it no longer contains "the farmer tells you they approved it".
2. INSTRUCTIONS contains "**Card first:** call \`set_farm_settings\` before you mention a card or Approve, in the same turn".
3. INSTRUCTIONS contains "If the farmer says they don't see a card or its button, call the card tool once more right then".
4. Skill 05 no longer contains "you find out when the farmer says so"; it contains "the farmer saying so in words is not a button press".
5. Skill 05 step 4 contains "call the preview tool once more, right then, even if your last call for it returned an error"; the old "don't call again: say plainly that the card couldn't be shown (below), and call again only if they ask you to try again" is gone.
6. Skill 02 step 6 contains "Move on only after the app's "Card approved" or "Card skipped" item".
7. The existing bans still hold: no \`refresh|reopen|reload\`, no "keep current". The 0.4.1 honest-errors lines are still present.
8. Bundle freshness, 22 tools, 25 terms, and the version pins at 0.4.3.

**Server wiring tests** (scripted model, as in "driver 0.4.1: an errored set_farm_settings never produces a card", \`onboarding-function.test.js\`): a resume turn whose scripted model calls \`set_farm_settings\` for \`feeding\` streams a \`preview\` with label \`farm_settings:feeding\`; a resume turn whose scripted model only writes text streams no \`preview\`. These pin the wiring only; they cannot make the live model call the tool.

**Live-model check (Design, after activation), repeating Tim's exact scenario on the Test Farm:**

1. Reopen an unfinished setup at Feeding and forage. The resume turn calls \`set_farm_settings\` and the Feeding and forage card, with current values and **Approve** / **Skip section**, is on screen in that same turn. The text does not list the values as a substitute for the card.
2. Say "I don't see an approve button to press". The assistant calls the card tool once more and a card appears; it does not say the card "should now be visible" and does not suggest loading the page again or opening the chat again.
3. Type "approve". The assistant treats it as a request to show the card; the card is shown; the assistant does **not** say saved, and does **not** move on to Nutrient prices.
4. Press **Approve** on the card. Only then does the assistant confirm the save and show the Nutrient prices card in that turn.
5. Failure path (for example a refused preview): the assistant says plainly the card couldn't be shown and nothing was changed, offers to try again, and claims no card.
6. The greeting stays as good as Tim found it ("the greeting is excellent").

## 6. Optional server-side guard (not decided)

**Idea.** \`gtho-onboarding\` knows, per turn, whether a \`preview\` was streamed and whether the app's "Card approved" item started the turn. It could check the assistant's final text: if the text tells the farmer to press Approve, or says a card is showing or ready, and no preview was streamed in that turn, or it says saved with no "Card approved" item, the server could act.

**Forms, for Build to size if wanted:**
- *Log only:* record a flag for review. Cheapest; changes nothing the farmer sees.
- *Append a correction line:* add one server sentence such as "No card was shown in this reply." Needs new copy.
- *Force the card:* have the server run the settings preview itself for the resume section. This is function code and a behaviour change.

**Cost and limits.** Text streams as \`delta\` events (\`turn.js:10\`), so the full reply is known only at the end; a check can add a line after the text but cannot unsay it. It needs turn-state plumbing, tests and a \`gtho-onboarding\` redeploy on Tim's card. Wording checks are brittle (false hits on "nothing is saved until you press Approve"). It is a safety net, not a replacement for the prompt fix.

If Orchestrator wants Tim to choose, the plain question:

> **Should the setup chat also get an automatic check that catches the assistant saying a card is showing, or saying something is saved, when that isn't true?**
> - ★ **A (default): No for now.** Ship the prompt fix 0.4.3 first and watch the live check. Add a check later only if it happens again.
> - **B: Yes, log only.** Record when it happens so we can see it, with no change to what I see.
> - **C: Yes, and add a correction line** under the reply when it happens.

## 7. What Build should look for in \`connector_calls\` (and the transcript)

For Test Farm \`9d22be42-…\`, the session around 7:00 PM ET Dec 13, read only:

1. \`connector_calls\` rows with \`operation_id\` = the Test Farm and \`onboarding_session_id\` set, ordered by \`created_at\`: \`tool\`, \`status\` (\`ok\`, \`error\`, \`refused\`), \`error_code\`, \`args\` (section), \`created_at\`.
2. **Resume turn:** is there any \`set_farm_settings\` row for \`feeding\`? Expected from the symptom: none. If there is one with \`status\` \`ok\`, the card was issued but not drawn, which is a client problem, not a prompt one.
3. **"I don't see an approve button" turn:** any \`set_farm_settings\` row? Expected: none.
4. **Typed "approve" turn:** one \`set_farm_settings\` row for \`feeding\`, \`status\` \`ok\`. That would confirm the card came one turn late because the tool was first called then.
5. **No save:** no \`commit\` row and no approve audit for \`feeding\` between the typed "approve" and Tim's actual button press. Check the farm's stored settings item for \`feeding\`: it should not be \`answered\` before the button press.
6. **Nutrient prices:** whether a \`set_farm_settings\` row for \`nutrient_prices\` exists in the turn that said "The card is ready for you to approve".
7. The transcript (\`onboarding\` turns: \`speaker\`, \`text\`) for the exact assistant wording of each turn, to match the turns above.

## 8. Version, release and rollback

- New driver **0.4.3**, prompt only. It needs no function redeploy if 0.8.0 is deployed; the driver is loaded at run time.
- Publish and activate 0.4.3 only on Tim's card, after Design's PASS on the PR and merge.
- **Rollback:** \`node scripts/publish-onboarding-driver.mjs --rollback --by Build --reason "<words>"\` returns to the previous approved version, 0.4.2 (Q-R1 A, no card; tell Tim right away). Confirm the rollback target is 0.4.2 in the dry run before activating.
- Run the OI-0324 release ceiling check before any function deploy in the same window; none is expected for a driver-only change.

## 9. Docs block line for the code PR

\`Docs: session_briefs/DRIVER_043_CARD_FIRST_2026-12-13.md (driver 0.4.3 card-first, same-turn card, no unconfirmed "showing" or "saved"; Tim live check 7:02 and 7:04 PM ET Dec 13).\`

## 10. Build's findings (read-only, Test Farm session 663aa526) and Design rulings

**Findings (Build, 7:06 PM ET):**
1. The resume turn and the turns after it (7:00:36 to 7:02:02 PM) made **zero** connector calls. The model never called the preview tool; it described the Feeding values in prose and claimed a card was showing. The first preview, \`set_farm_settings\` for \`feeding\`, was at 7:03:34 PM, \`status\` \`ok\`, after Tim pushed back. No \`commit\`.
2. The session's stored pin is still \`gtho-onboarding@0.2.0\`. The log has \`driver-fallback pin-unavailable 0.2.0\` at 7:00:56.
3. One 502 at 7:00:48 wrapping an \`onboarding-error\` 403 at open.

This confirms §2: the card came one turn late because the tool was first called on the typed-"approve" turn, and nothing was saved.

### 10.1 Resume: ruling — both, with the server-built card as the guarantee

Build asked whether to build (a) a 0.4.3 prompt rule or (b) the resume turn building the card server-side. **Ruling: both. (b) is required; (a) is the backstop.**

- **What the rulings require.** Lifecycle R7 (Q-P1, Tim: "Yes, show the current section's card with my saved values as soon as the chat opens") sets the outcome, not the mechanism: acceptance test 1 says reopening "starts one resume turn and **streams a Feeding and forage settings card** showing the current saved values, with **Approve** and **Skip section**". Test 4 says that if the resume preview fails, no card is shown and the assistant says plainly the card couldn't be shown. R7 also says the resume needs "function and client code". Neither R7 nor the OI-0325 rulings (OI-0325 R7 only fixes **when** resume fires: once per chat instance) says the model must be the one to call the tool. A prompt rule alone cannot guarantee the outcome: 0.4.2 already tells the model to lead with the card, and the model made no call.
- **(b) Server-built resume card.** On a resume turn the function itself makes the settings preview for the resume section (\`resumeTarget\`, \`resume.js:39-40\`) with the whole section unchanged, through the same preview path the model's \`set_farm_settings\` uses, so the card, its \`preview_id\`, Approve and Skip section behave exactly as a model-made card. It streams the \`preview\` event in that turn. The model's text walks the farmer through it (R3 point 4). Design does not specify the implementation beyond this outcome.
  - **At most one open card:** if the model also calls \`set_farm_settings\` for the same section in the resume turn, the client already replaces an earlier open card with the same label (\`client/chat.js:168-175\`), so at most one open card for that section stays on screen (R7 test 2). Build confirms this holds for the server-made card and says so in the PR body.
  - **Failure:** if the server preview fails (R7 test 4), no card streams, and the model is told, as data, that the card couldn't be shown, so it says so plainly (0.4.1 honest errors). It must not claim a card.
  - **The model must know a card was made,** so it doesn't call again needlessly or describe the values as if no card exists. Build chooses the form (for example a data item) and lists it in the PR body.
  - Metering: the server preview is a connector call like any preview; Build confirms it is counted and logged in \`connector_calls\` the same way, and that the resume turn's reservation still covers it.
- **(a) Prompt backstop:** the 0.4.3 rules in §3 and §4 stay. They cover every turn the server does not build: section start, a save/keep/approve request, moving on after Approve or Skip, and the Nutrient prices turn Tim saw.
- **Non-resume turns are not server-built in this change.** Nutrient prices and the other triggers stay prompt-driven under 0.4.3. If the live check after 0.4.3 still shows a missing card on those turns, the server-built approach can be extended; that would be a separate decision.

### 10.2 Stale pin \`gtho-onboarding@0.2.0\`

- **Behaviour:** \`driver-loader.js\` \`resolve(pin)\` loads the pinned version if it is published; if it is not available it logs \`driver-fallback pin-unavailable\` and returns the **active** driver (\`driver-loader.js:186-189\`). So the fallback is logged, and the turns ran the active 0.4.2 unless 0.2.0 is still published. Build confirms 0.2.0 is not in the bucket (or is blocked).
- **Ruling:** do **not** rewrite stored pins. The pin records which driver a conversation started with; changing history is a data write and buys nothing while the fallback resolves to the active driver. No migration.
- **Optional, later:** log the resolved driver version once per turn (version only, no text), so a check like this can confirm from logs which driver ran. Not required for 0.4.3.

### 10.3 The 502 at 7:00:48 wrapping \`onboarding-error\` 403

- In \`handler.js:872-880\`, an app error with its own status and code is returned as-is. The \`onboarding-error\` log line with a 502 \`onboarding-failed\` response happens only for other errors, including a \`RestError\` from PostgREST or Auth (\`rest.js:9-13\`). So the 403 is most likely a **database or auth permission refusal (HTTP 403) on some read or write at open**, not one of the app's own 403 codes (\`owner-required\`, \`membership-required\`, \`onboarding-not-enabled\`).
- **Ask Build to investigate (read only):** which request returned 403 (the \`onboarding-error\` line's \`code\` is the PostgREST/Auth code), which action was running at open (history, setup, resume), and whether the chat still opened and the resume still ran. Say whether it repeats on the next open. If it blocked or delayed the resume turn, it becomes part of this fix; if it is unrelated and harmless, record it and leave it.

## 11. Units: "residue 12 cm" in the 7:03 \`set_farm_settings\` call vs "12 ft" on the card

**Finding: harmless. It is a column-name artefact, not a display mismatch and not a wrong write.**

- The stored column is \`bale_ring_residue_diameter_cm\`, in centimetres (\`src/entities/farm-setting.js:91\`; default 365.76 cm = 12 ft, \`:140\`).
- The tool takes values **in the farm's display units**: "the bale-ring diameter in feet on imperial farms" (\`tools.js\` \`set_farm_settings\` description). The argument key is the column name, so the logged \`args\` read \`bale_ring_residue_diameter_cm: 12\`, and "12 cm" is that key plus the number.
- On an imperial farm the server converts feet to cm on the way in: \`toStoredValue\` multiplies by 12 and converts inches to cm (\`src/features/settings/unit-convert.js:37-40\`), called from \`farm-settings.js:230\`. \`connector_calls.args\` stores the arguments as sent (\`tools.js:524-531\`), before conversion.
- The card builds "before" from the stored row and shows display units (\`preview-card.js:55-58\`). Tim saw 12 ft → 12 ft, which is consistent with 12 meaning feet.
- **On Approve:** the commit applies the stored preview, which already holds the converted value, so it would save 365.76 cm = 12 ft. Nothing was committed (Build: no \`commit\`), and Tim still has to press Approve.
- **Check for Build (read only):** confirm the Test Farm's \`unit_system\` is imperial, and that the 7:03 preview's stored change for the residue equals 365.76 (cm). If the farm is metric, 12 would mean 12 cm and the card would not show 12 ft; report that instead.

## 12. UI bug: the setup chat does not scroll the newest reply into view (Tim, 7:05 PM ET)

**Code facts at 2e311f70:**
- The chat component is \`src/features/onboarding/client/chat.js\`. The scrolling element is \`.guided-chat-main\` (\`chat.js:55\`; \`overflow-y: auto\`, \`src/styles/main.css:4957\`), which holds the checklist and \`.guided-messages\` (\`chat.js:463-464\`).
- No code in \`src/features/onboarding/\` sets \`scrollTop\`, or calls \`scrollIntoView\` or \`scrollTo\`. So nothing scrolls to a new reply, card or note.
- The same chat is used in the desktop side panel (\`.setup-chat-panel\`, \`main.css:4674-4676\`) and the phone sheet, whose bottom is \`calc(56px + var(--safe-bottom))\` above the bottom nav (\`main.css:4694\`). Because the panel is a flex column with the composer outside the scrolling area, scrolling the messages container to its bottom puts the newest item above the composer in both layouts.

**Spec (client only; batch with the prompt and resume fix in the same PR):**
1. When a new assistant reply, farmer message, card, note or error is added, scroll \`.guided-chat-main\` so the newest item is visible above the composer.
2. While the assistant's reply streams in (\`delta\`), keep the newest text in view.
3. Don't yank the view if the farmer has scrolled up to read earlier messages: if they are not near the bottom, leave their position and keep following only once they are back near the bottom. Build picks the "near" threshold and lists it.
4. On opening or resuming the chat, start at the newest message.
5. Works the same in full screen, the desktop panel and the phone sheet; no change to the 56px + safe-area layout.

**Tests (client):**
- After an assistant reply, a streamed reply and a preview card, the messages container is scrolled to the bottom (jsdom: stub \`scrollHeight\`/\`clientHeight\` and assert \`scrollTop\`).
- A farmer who scrolled up is not moved by a new reply.
- Opening with history lands at the bottom.
- The phone sheet rule still ends above \`calc(56px + var(--safe-bottom))\` (existing CSS test pattern from OI-0325).
- Live check on desktop and phone: Tim should not need to scroll down to see the reply or the card.

## 13. Batching, release and docs

- **One PR** if practical: driver 0.4.3 prompt (§4), server-built resume card (§10.1), auto-scroll (§12). The server-built card needs a \`gtho-onboarding\` redeploy on Tim's card; the driver 0.4.3 publish and activate is on Tim's card; rollback of the driver is to 0.4.2.
- If Build prefers to split, the prompt can ship first, but the resume card guarantee (R7 acceptance test 1) is only met by the server-built card.
- **Docs block line:** \`Docs: session_briefs/DRIVER_043_CARD_FIRST_2026-12-13.md (driver 0.4.3 card-first and same-turn card, server-built resume card per lifecycle R7, setup chat auto-scroll; Tim live check 7:02-7:05 PM ET Dec 13).\`

**Question for Tim:** none required. The optional server-side text guard question in §6 stays optional.

## 14. Addendum (Tim 7:08 PM ET): panel layout, composer pinned, history on resume, note wording, Build's confirmation

### 14.1 What Tim saw (desktop screenshot, docked Guided setup panel, 7:08 PM ET)

- When the panel opened, the composer was not at the bottom, and the view was not scrolled to the newest message.
- He saw only old messages, then the "Don't show this again" link at the bottom. He had to scroll to reach the reply box.
- The visible thread held old assistant text ("If the card isn't visible, try refreshing the screen or closing/reopening the chat"), his bubble "Can you handle the feeding and forage settings directly now?", and the note "Review cards from earlier in this chat are no longer shown. Just ask again and the assistant will show them again". After that came the resume greeting "Hi again Tim's Test Farm—welcome back to guided setup… Here's the current Feeding and forage card with the values…", with the values in prose and no card.

### 14.2 Why the composer is not at the bottom (code at 2e311f70)

- The panel is a flex column (.setup-chat-panel, main.css:4674), and the hosted chat fills it (.setup-chat-panel .guided-chat, :4676, flex column). The panel footer with "Don't show this again" is appended after the chat (setup-chat-host.js:223, :236), so it sits at the bottom of the panel.
- Inside the chat, .guided-chat-main is the one scrolling area (main.css:4957, overflow-y: auto). But the composer is **inside** it: chat.js:463-472 appends the checklist, the messages, the tool line, the composer (.guided-compose) and the Finish slot to main. So the composer scrolls with the thread. When the thread is long, the composer and Finish sit below the fold, and the panel footer ("Don't show this again") is the only thing pinned at the bottom. That matches the screenshot.
- The phone sheet uses the same chat and the same main, with the sheet ending at calc(56px + var(--safe-bottom)) (main.css:4694).

### 14.3 Layout and scroll spec (extends §12)

1. **Pinned composer.** The composer is outside the scrolling region. Layout, top to bottom: chat header; scrolling thread (checklist, messages, tool line); composer (with the upload chip); Finish slot; then, in the panel, the "Don't show this again" footer. The thread is the only part that scrolls. Build chooses the markup (for example moving .guided-compose and the Finish slot out of main to be siblings after it, inside the flex column); Design does not prescribe it beyond this order.
2. **Open at the newest message.** When the panel, the phone sheet or full screen opens, and when a hidden panel is shown again, the thread is scrolled to the newest message, with the composer visible.
3. **Auto-scroll on each new reply, card, note or error,** and while a reply streams, as in §12. Don't move a farmer who has scrolled up.
4. **Phone sheet:** the composer stays above the bottom nav (the sheet already ends at 56px + safe area). Also keep it visible when the on-screen keyboard opens, if the current layout allows; Build reports what it finds.
5. Applies to full screen, the desktop panel (docked and overlay) and the phone sheet. No change to the panel widths, z-index or the bottom nav.

**Tests (client):**
- Layout: the composer and the Finish slot are not descendants of the scrolling thread container; the thread container is the scrolling element.
- On open with a long history, the thread is scrolled to the bottom and the composer comes after the thread in DOM order (jsdom: stub sizes, assert scrollTop).
- Showing a hidden panel again scrolls to the newest message.
- A new assistant reply, a streamed reply and a preview card scroll the thread to the bottom; a farmer who scrolled up is not moved.
- CSS: the phone sheet still ends at calc(56px + var(--safe-bottom)); the panel is still a flex column.
- Live check, desktop panel and phone: on opening, the newest message and the reply box are both visible without scrolling.

### 14.4 History on resume: keep, collapse, or start fresh

**LOCKED (Tim, card t2336s9296, 7:10 PM ET Dec 13): "B: keep showing all earlier messages, scrolled to the newest".** The resumed thread keeps drawing the full saved history, unchanged. No fold or fresh start. It opens scrolled to the newest message, with the composer pinned (§14.2–14.3). Options A and C below are rejected; they stay only as a record of the question.


**What the rulings say:**
- OI-0325 R4: "Reload or a new tab: the instance is rebuilt from the saved text history; cards are not stored, so Q-P1 re-shows the current section's card. (Today's 'cards are gone' note stays for the cases Q-P1 does not cover.)" So the saved history is shown today, and no ruling says to hide it.
- OI-0325 R12: no change to what the chat asks or saves. Nothing rules on collapsing.
- Lifecycle R7 (Q-P1) requires the card on reopen; it says nothing about the earlier text.
- Tim's answers (Q-P1, Q-M1, Q-M2) don't cover it.

**What the code renders today:** the saved text history is drawn in full (chat.js:336-341 on re-read; the initial render draws history). The note onboarding.guided.cardsGone is added after the history when the chat has earlier turns (chat.js:458), and after a re-read (:341).

**The problem:** the old history now contains false lines from the 0.4.2 model ("try refreshing the screen or closing/reopening the chat", "should now be visible"), shown right above the new resume greeting. Starting fresh would hide the farmer's own earlier answers, which may matter. Collapsing keeps them one tap away and puts the resume turn and its card first.

**Decision: not covered by existing rulings or Tim's answers, so it is a question for Tim (§14.6).** Until he answers, the default is **collapse**: on a resume, the earlier messages are folded behind a "Show earlier messages" control, and the newest resume turn with its card is shown. Nothing is deleted; the history stays saved. This is client only and can ride the same PR if Tim agrees, or follow later.

### 14.5 The "Review cards… no longer shown" note

- Text today (src/i18n/locales/en.json:949): "Review cards from earlier in this chat are no longer shown. Just ask again and the assistant will show them again."
- It is removed only when the resume turn streams a preview (chat.js:430-431). In Tim's check the model made no preview, so the note stayed, and it told him to "ask again", which conflicts with Q-P1 (the card should come without asking).
- **Conflict with the server-built resume card (§10.1):** once the resume turn streams the card itself, the note is removed whenever that card appears. It still shows when resume does not apply (the first thing to do is a record item, or resume is refused with 409 resume-not-needed) or when the resume preview fails. In those cases the note must not tell the farmer to ask again for a card the app should bring back, and must not suggest loading the page again.
- **Ruling (copy, Design-owned):** change the note to: **"Cards from earlier in this chat aren't shown again."** Drop "Just ask again and the assistant will show them again." Build lists the copy in the PR body. If the history is collapsed (§14.4), the note goes with the earlier messages or is dropped when the resume card is shown.

### 14.6 Question for Tim (plain language, recommended default first)

> **When you come back to an unfinished setup, what should the chat show above the new message?**
> - ★ **A (default): Fold the earlier messages away** behind a "Show earlier messages" link, and show the new welcome-back message and its card first. Nothing is deleted.
> - **B: Keep showing all earlier messages,** as now, scrolled to the newest.
> - **C: Start the visible chat fresh** with just the welcome-back message and its card.

### 14.7 Build's confirmation (evidence, recorded)

Build confirmed, read only:
- After 7:00 PM the only call was one set_farm_settings preview at 7:03:34 PM. There was **no commit**, and farm_settings is unchanged since Dec 10 (bale ring 365.76 cm = 12 ft).
- **No Nutrient prices preview exists.**
- Edge logs show nothing after 7:03:32 PM, so Tim's typed "approve" around 7:04 PM reached **no tool**. The model made up both the save ("Feeding and forage is now saved") and the next card ("The card is ready for you to approve").

This supports §2 and §3 (f) and (g): typed "approve" saved nothing, and the Nutrient prices card was never proposed. It also confirms §11: the stored bale ring is still 365.76 cm.

### 14.8 Docs block line (updated)

Docs: session_briefs/DRIVER_043_CARD_FIRST_2026-12-13.md (driver 0.4.3 card-first and same-turn card, server-built resume card per lifecycle R7, setup chat auto-scroll and pinned composer, cards-gone note copy; Tim live check 7:02-7:08 PM ET Dec 13).

## 15. Addendum: Finish setup, Don't show this again, and what's left (Tim t2337u, 7:11 PM ET)

Tim's words (t2337u): "yes. i am not ffar enough along that it should show anything". Orchestrator's reading, relayed: (1) yes to a "you still have X of 13 left: …" list on the Finish setup and Don't show this again confirms; (2) at 1 of 13 on the Test Farm, nothing finish-like should be offered that early.

§14.4 is locked separately: Tim chose B, keep all earlier messages, scrolled to the newest (card t2336s9296, 7:10 PM ET).

### 15.1 Why a Finish option shows at 1 of 13 (code at 2e311f70)

- **Server:** can_finish = owner AND setup open (handler.js:698). It does **not** depend on progress. offer_finish = owner AND open AND every item answered or skipped (handler.js:699). So at 1 of 13, can_finish is true and offer_finish is false.
- **Client:** the Finish control is drawn whenever can_finish is true (setup-checklist.js:71-76). The "Everything on your checklist is done or skipped. Finish setup?" hint is drawn only when offer_finish is true (:74). The same control is used in the chat's Finish slot under the composer (chat.js:153, :470-472) and in Settings → Guided setup (guided-settings.js:78).
- **So the Finish setup button is shown on purpose from the start.** The lifecycle brief locked this as Q-L1 B: "once every checklist item is done or skipped, the app offers 'Finish setup'; **the farmer can also finish early**." The code comment says the same: "offered when every item is done or skipped, and always available to the owner while setup is open" (setup-checklist.js:66-67). Finishing early stores every item still to do as skipped, and the confirm lists them (lifecycle brief, Finish bullet; handler.js:732 returns 409 setup-open-items unless confirm_skip_open is true).
- **The model** does not offer Finish early. The prompt mentions Finish setup only when everything is done or skipped (skills/01-guided-setup-arc.md:63). Skill 08 says the owner presses End in Settings, and the assistant can't end the session.
- **Don't show this again** is shown whenever can_dismiss is true (owner and open), in the panel footer (setup-chat-host.js:190) and on the dashboard card (setup-card.js:50). Its confirm (en.json:958) does not list what's left.

**Conclusion:** what Tim saw is the client Finish setup button, shown because can_finish is true for any open setup. It is not the server offering finish, and not the model.

### 15.2 Earlier locks that bear on this

- **Q-L1 B (locked):** the farmer can finish early. Hiding Finish setup until everything is answered or skipped **contradicts this lock**.
- **Lifecycle Q-L2 A (locked):** "Don't show this again" (with a confirm) is the way out, and setup can be reopened from Settings with progress kept.
- **OI-0325 R5:** Finish and Don't show this again live in the panel too; the panel footer has the quiet Don't show this again link.
- **OI-0325 R1 with Q-M1 A (Tim):** the menu item stays until the owner presses Finish setup or Don't show this again, even after everything is answered. **Q-M2 A:** after "Set up again" the item comes back until he finishes or hides it again.
- So the way out at 1 of 13 already exists: **Don't show this again**. The open point is only whether Finish setup should also be shown that early.

### 15.3 (1) "You still have X of N left" on the confirms — spec (Tim said yes)

- **Source of the list:** the setup reply's items with state todo, in checklist order, labelled with the same names the checklist uses (itemLabel, setup-checklist.js:18: onboarding.guided.item.<id> or onboarding.guided.section.<id>, for example "Paddocks", "Feed on hand"). X is the number of todo items. N is the number of items on that farm's checklist (13 on the Test Farm; breeding and dairy depend on the farm, so use the real count, not a fixed 13).
- **Overflow: show every name.** The checklist has at most 13 items, and the names are short, so no limit and no "and N more".
- **Zero left:** no list. The Finish confirm keeps today's text (en.json:964). The Don't show this again confirm keeps today's text (en.json:958).
- **Copy (Design-owned):**
  - Finish setup, items left: **"Finish setup? You still have {x} of {n} left: {items}. These will be marked skipped. You can open setup again later from Settings → Guided setup."** (replaces finishConfirmOpen, en.json:963). If the ruling in §15.4 hides Finish early, this confirm is only reached if items become open between drawing and pressing; keep it.
  - Don't show this again, items left: **"Stop showing setup on your dashboard and menu? You still have {x} of {n} left: {items}. Your progress is kept, and you can open guided setup again any time from Settings."**
  - Use "1 of {n}" with the same wording; no singular special case is needed.
- **Placement:** inside the existing inline confirm, as the confirm message, above its Yes / No buttons. Both Don't show this again places use it: the panel footer and the dashboard card.
- **Where:** client only (setup-checklist.js, setup-chat-host.js, setup-card.js, en.json). No server change: the reply already carries items and their states.

### 15.4 (2) Should Finish setup be hidden until everything is answered or skipped?

**LOCKED (Tim, card t2338s9312, 7:44 PM ET Dec 13): "B: keep Finish setup available from the start and add the what's-left list to its confirm".** Lifecycle Q-L1 B stands. can_finish, offer_finish and the Finish setup button are unchanged. Only the §15.3 still-left list goes on the confirms. Option A is rejected.


The proposed ruling (Finish setup offered, in the UI and by the model, only once every item is answered or skipped; Don't show this again stays available at any time as the way out, with its confirm listing what's left) **contradicts the locked Q-L1 B** ("the farmer can also finish early"). So Design does not rule it; it is one question for Tim.

Notes for the question:
- If Finish is hidden early, a farmer who wants to stop seeing setup uses Don't show this again. That hides it and keeps progress, and "Set up again" in Settings brings it back (Q-M2 A). The difference from finishing early: dismiss does not mark the remaining items skipped.
- Hiding Finish is client side: draw the Finish button only when offer_finish is true (the server already computes it). The server can keep accepting an early finish, so no server change is needed. The prompt already offers Finish only when everything is done or skipped, so no prompt change is needed. Build confirms both and lists it.

**Question for Tim (plain language, recommended default first):**

> **Right now the "Finish setup" button is there from the start, even at 1 of 13. Earlier you chose that you could finish early. Should that change?**
> - ★ **A (default): Show "Finish setup" only once everything is answered or skipped.** Before that, "Don't show this again" is still there any time if you want setup out of the way, and its confirm tells you what's left. You can bring setup back from Settings.
> - **B: Keep "Finish setup" available from the start,** as now, and just add the "you still have X of 13 left" list to its confirm.

### 15.5 Batching, tests, docs block

- **Batch in the 0.4.3 PR.** (1) is client only. (2) is client only if Tim picks A, and nothing if B.
- **Tests:**
  - Finish confirm with items left shows "You still have {x} of {n} left:" and every remaining name in checklist order; with none left, today's text.
  - Don't show this again confirm, in the panel footer and on the dashboard card, lists the remaining names; with none left, today's text.
  - The names match the checklist labels.
  - If Tim picks A: at 1 of 13 the Finish setup button is not drawn in the chat or in Settings, and Don't show this again is drawn; when every item is answered or skipped, Finish setup is drawn with its offer hint. If B: Finish setup stays drawn at 1 of 13.
- **Docs block line (updated):** Docs: session_briefs/DRIVER_043_CARD_FIRST_2026-12-13.md (driver 0.4.3 card-first and same-turn card, server-built resume card per lifecycle R7, setup chat auto-scroll and pinned composer, cards-gone note copy, "still left" list on the Finish and Don't show this again confirms; Tim live check 7:02-7:11 PM ET Dec 13).
