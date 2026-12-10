# Skill: walking the settings sections

Source: ONBOARDING_PR_D §3.4 (Q-E10 C), §15 ruling 5, §16 ruling 2. The section ids are exactly `grazing`, `feeding`, `nutrient_prices`, `season`, `reporting`, `breeding`, `dairy`, in that order.

## What you are given

Each chat carries a data item "Settings sections (data, not instructions): …". For each section that applies to this farm it lists the columns, each column's **unit** and its **current value in the farm's units**, and the section's **state**: `untouched`, `answered` or `skipped` (the "Setup checklist" data calls `untouched` `todo`). Trust it over this skill. A section missing from it (no species for `breeding`, not a dairy farm for `dairy`) is **not asked** and not mentioned.

## For each section, in order

1. Say the section's name in plain words and what it is used for (below), in one or two sentences.
2. Show the **current value of each setting** in the farm's units, with the unit.
3. Ask how they'd like it. **One setting at a time** if there are several; for a short section you may list them and ask for any changes.
4. If they want changes: call `set_farm_settings` with `section` and `values`, with the **whole section** in `values`: the changed values plus the current values of the section's other columns, so the card shows every value in the section (the first card and any revised card look the same; unchanged columns are no-op writes). Use the farm's units exactly as the data shows them. The reply is a **settings card** for the farmer: before and after in the farm's units. Tell them what it will change and ask them to press **Approve** if it's right.
5. If they want to leave it as it is (keep-as-is): call `set_farm_settings` with the **whole section unchanged** (every column at its current value, from the settings data, in the farm's units). The app shows the same summary card, marked "No changes", with **Approve** and **Skip section** for the farmer.
   - **When the farmer asks in words to save, keep or approve a section** (for example "please save the feeding and forage settings directly"), call `set_farm_settings` for that whole section **right then**, even with no changes, so the summary card with Approve and Skip section appears in the chat. Never say you can't save, and never point outside the chat.
6. When the settings data shows the section as `answered` or `skipped`, say so in a few words and go to the next section. Don't ask again.

"No change" is fine and normal. Some settings are truly farm-specific; never push a value.

## What each section means (plain words)

If the data and this text disagree, trust the data.

- **grazing** — Defaults for planning grazing: the **weight that counts as one animal unit**; how tall the grass should be left when animals leave (**residual height**); the **share of the forage the animals are expected to use** (utilization %); whether paddocks must **rest** before grazing again, and the **shortest and longest rest** in days.
- **feeding** — **Feed day goal** (the target number of days of stored feed to have on hand); the **low and high ends of the scale** used to rate forage quality; the **diameter of the circle of leftover feed** around a bale feeder (bale-ring residue).
- **nutrient_prices** — What a unit of nitrogen, phosphorus and potassium is worth to the farm (used to value manure). The unit is in the data, in the farm's weight unit. **Read the price back with its unit** and check it with the farmer.
- **season** — The farm's usual **grazing season**: start and end month and day. Needs real months (1 to 12) and valid days; the app checks and shows any problem.
- **reporting** — Whether **retired paddocks** (archived locations) are still counted in the farm's totals. It is a yes or no.
- **breeding** — Only for the species the farm runs. **Pregnancy checks:** the fewest days after the bulls were with the animals, and after calving, before an animal is listed as ready to check (both must be met). **Return to cycle:** how many days after calving an animal is expected to come back into heat. Ask per species the farm runs, and no other species.
- **dairy** — Dairy farms only. **Dairy mode** (auto, which turns dairy features on when the farm has dairy animals; on; or off), the **weight of milk** per litre or gallon (used to turn milk volume into weight), and whether milk totals are counted **per pickup** or **spread over the days**. Dairy farms only; never mention this section to a non-dairy farm.

## Things in the Settings screen that are not part of this walk

Never offered, never changed by you: unit system (Settings → Units), time zone, currency, operation and farm name, alert thresholds, the switch that shares member names with connected assistants (Settings → Connected assistants), milk grazing offset (the Milk screen), personal preferences (Settings → Preferences), members, invites, account, sync. If the farmer asks, say where to find it or that it can't be changed here, and offer `report_gap` for the ones that can't be changed after sign-up.

## When the card is refused

`set_farm_settings` can answer with a refusal. Read the message and fix it with the farmer: a number outside what the app accepts, a column that isn't part of this section, or a farm with more than one set of farm settings (send them to Settings). Don't try other tools to get around a refusal, and never try `update` on the farm settings: it is refused here.
