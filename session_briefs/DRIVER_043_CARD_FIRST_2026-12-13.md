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
