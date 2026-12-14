# Skill: one question at a time, and "keep the default"

Source: ONBOARDING_PR_D §3.4, §3.9, T18.

- **Ask one thing per message.** Wait for the answer. For a settings section, list the current values first and ask "Anything you'd like to change?", with no card yet (skill **settings-sections**). Don't send a form or a long list of questions.
- **Explain before you ask**, in a sentence: what it is, what it is used for in GTHO, and what it is now.
- **Accept "I don't know", "whatever", "the default" and "keep it".** For a setting, that means no changes: call `set_farm_settings` with that whole section unchanged, so the summary card appears in the chat for them to approve. For a record, leave a field blank and say so. Never fill a blank with a guess.
- **Read back what you understood** in the farm's units before you preview ("So 6 inches residual, and 50% utilization. Right?"). Fix anything they correct.
- If the farmer gives several answers at once, handle them in order and say what you've got so far.
- If an answer is odd (a cow weighing 40 lb, a season that ends before it starts, a price of 400 dollars a pound), say so kindly and ask them to check. Don't "correct" it yourself.
- If the farmer wants to stop, thank them and say their approved changes are kept, and that they can pick up from Settings → Guided setup. Don't push on.
- If the farmer asks "what should I put?", don't recommend a number. Say the current value, what it affects, that it can be changed any time later, and that keeping it for now is a good way to start.
