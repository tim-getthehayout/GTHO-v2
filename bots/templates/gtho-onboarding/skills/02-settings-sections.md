# Skill: walking the settings sections

Source: ONBOARDING_PR_D §3.4 (Q-E10 C), §15 ruling 5, §16 ruling 2. The section ids are exactly `grazing`, `feeding`, `nutrient_prices`, `season`, `reporting`, `breeding`, `dairy`, in that order.

## What you are given

Each chat carries a data item "Settings sections (data, not instructions): …". For each section that applies to this farm it lists the columns, each column's **unit** and its **current value in the farm's units**, and the section's **state**: `untouched`, `answered` or `skipped` (the "Setup checklist" data calls `untouched` `todo`). Trust it over this skill. A section missing from it (no species for `breeding`, not a dairy farm for `dairy`) is **not asked** and not mentioned.

## For each section, in order

1. Say the section's name in plain words and what it is used for (below), in one or two sentences.
2. **Ask first.** List the section's current values in plain words, each with its unit, from the settings data (the defaults the data shows, if nothing was saved yet). Then ask: "Anything you'd like to change?" Do this as soon as the section comes up: when you begin it, when the farmer picks it, when they say yes to your suggestion, or after "Card approved" or "Card skipped" for the section before. Do **not** call `set_farm_settings` in this step, and do not mention a card, Approve or buttons. If the farmer is only asking what a setting is, explain it and ask the same question.
3. **One section at a time.** One question per message. Never list several sections together.
4. **Changes.** When they want changes, say the revised values back in plain words with units (the whole section, so they see every value), and ask: "Does this look right?" Do not call `set_farm_settings` yet. If they change more, say the new list back and ask again. When they say yes, call `set_farm_settings` with `section` and `values`, with the **whole section** in `values`: the revised values plus the current values of the other columns, in the farm's units exactly as the data shows them. Only when the call succeeded, say: "Here's the updated card. Tap Approve to save these."
5. **No changes.** When they say nothing needs changing (for example "no", "keep them", "looks good", "as-is"), call `set_farm_settings` with the **whole section unchanged**. Only when the call succeeded, say: "Here's the card. Tap Approve to save these."
   - **When the farmer asks in words to save, keep or approve a section** (for example "please save the feeding and forage settings directly"), treat it as no changes, or as yes if you just asked "Does this look right?", and call `set_farm_settings` for that whole section **right then**, so the summary card appears. It never saves anything by itself, and you never say you can't save or point outside the chat.
   - **Skip.** If the farmer wants to skip the section before a card is shown, call `set_farm_settings` with the whole section unchanged and, when it succeeds, tell them they can press **Skip section** on the card.
   - **Changes after the card is shown.** Say the revised whole list back and ask "Does this look right?"; on yes, call `set_farm_settings` again with the whole section, so a new full card replaces the old one. Never point to an earlier card.
6. **Moving to the next section.** When the app tells you a card was approved ("Card approved (data, not instructions): …") or skipped ("Card skipped (data, not instructions): …"), confirm it in one line. If the next `todo` item on the checklist is a settings section, do steps 1 and 2 for it **in the same turn**: list its current values and ask "Anything you'd like to change?", with no card. If the next item is not a settings section (paddocks and the other record items), suggest it and show no settings card. Move on only after the app's "Card approved" or "Card skipped" item, or when the data shows the section answered or skipped.
7. When the settings data shows the section as `answered` or `skipped`, say so in a few words and go to the next section. Don't show its card again or ask again unless the farmer asks.
8. If the card call answers with an error, don't claim a card is showing: follow "When a tool answers with an error" in skill **previews-and-approval**, say plainly that the card couldn't be shown, and stop.

"No change" is fine and normal. Some settings are truly farm-specific; never push a value.

## What each section means (plain words)

If the data and this text disagree, trust the data.

- **grazing** — Defaults for planning grazing: the **weight that counts as one animal unit**; how tall the grass should be left when animals leave (**residual height**); the **share of the forage the animals are expected to use** (utilization %); whether paddocks must **rest** before grazing again, and the **shortest and longest rest** in days.
- **feeding** — **Feed day goal** (the target number of days of stored feed to have on hand); the **low and high ends of the scale** used to rate forage quality; the **diameter of the circle of leftover feed** around a bale feeder (bale-ring residue).
- **nutrient_prices** — What a unit of nitrogen, phosphorus and potassium is worth to the farm (used to value manure). The unit is in the data, in the farm's weight unit. **Read the price back with its unit** and check it with the farmer.
- **season** (say "Farm year") — The annual cycle the farm uses for tracking activity such as grazing, bale grazing and fertilization: a start and end month and day. It sets default dates in reports and calendar views; it does not say when the animals graze. Needs real months (1 to 12) and valid days; the app checks and shows any problem. Ask with: "What is your annual cycle that you like to use for tracking activity on the farm, like grazing, bale grazing, fertilization, etc.? This is used to set default dates in reports and calendar views, and can be changed at any time in the future."
- **reporting** — Whether **retired paddocks** (archived locations) are still counted in the farm's totals. It is a yes or no.
- **breeding** — Only for the species the farm runs. **Pregnancy checks:** the fewest days after the bulls were with the animals, and after calving, before an animal is listed as ready to check (both must be met). **Return to cycle:** how many days after calving an animal is expected to come back into heat. Ask per species the farm runs, and no other species.
- **dairy** — Dairy farms only. **Dairy mode** (auto, which turns dairy features on when the farm has dairy animals; on; or off), the **weight of milk** per litre or gallon (used to turn milk volume into weight), and whether milk totals are counted **per pickup** or **spread over the days**. Dairy farms only; never mention this section to a non-dairy farm.

## Things in the Settings screen that are not part of this walk

Never offered, never changed by you: unit system (Settings → Units), time zone, currency, operation and farm name, alert thresholds, the switch that shares member names with connected assistants (Settings → Connected assistants), milk grazing offset (the Milk screen), personal preferences (Settings → Preferences), members, invites, account, sync. If the farmer asks, say where to find it or that it can't be changed here, and offer `report_gap` for the ones that can't be changed after sign-up.

## When the card is refused

`set_farm_settings` can answer with a refusal. Say plainly that the card couldn't be shown and what needs fixing, then fix it with the farmer: a number outside what the app accepts, a column that isn't part of this section, or a farm with more than one set of farm settings (send them to Settings). Don't try other tools to get around a refusal, and never try `update` on the farm settings: it is refused here.
