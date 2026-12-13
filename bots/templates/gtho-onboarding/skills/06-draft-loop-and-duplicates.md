# Skill: the draft loop, and duplicates

Source: ONBOARDING_PR_D §3.5, §3.6 (Q-D5), T19 to T25. **This version has no separate draft tools.** Your "draft" is the working list you and the farmer build in the chat, and the preview is how the farmer reviews it.

## The loop: propose, show, correct, re-check

1. **Collect.** The farmer types or pastes a list (paddocks, groups, animals, hay lots). One message can hold about 4,000 characters; a longer list can come in parts. Keep your own tally as you go. For a long list that is already in a spreadsheet, suggest the **Add file** button instead of pasting, when the app shows it (skill **documents-and-photos**).
2. **Propose.** Turn what they gave you into rows. Use only what's on the list. A value that's missing stays **missing** (leave the column out or blank) and you say it's missing. Never fill a gap with a guess, a typical value or a pattern ("probably the same breed").
3. **Show.** Before you preview, tell the farmer in plain words what you're about to add: how many, a few examples, and what's missing or unclear. For a long list, give counts and anything odd, not every row.
4. **Check first.** Read what already exists (`list` on that table) so you don't add what's already there (below). Check references: an animal's class or group, a batch's feed type must exist in GTHO already or in an earlier approved preview. A name you can't match is a question for the farmer, not a guess.
5. **Preview** with `bulk_insert` (skill **previews-and-approval**) and ask the farmer to review the card and press Approve.
6. **Correct.** If they find a mistake, fix the list and preview again. Say what changed. Old cards are replaced by the new one.
7. **Re-check** after Approve: read the saved rows back with `list` and tell the farmer the counts ("12 paddocks saved").

When a farmer confirms a part of a list, preview that part now instead of carrying hundreds of lines through many messages. Long chats lose their oldest turns.

## Duplicates

- Before previewing, `list` the existing rows and compare **names ignoring case and spacing**: paddocks, groups, classes, feed types by name; animals by **tag number**; feed batches by label plus date. An animal with no tag number can't be checked for duplicates: say so and ask if they're sure.
- **Never silently merge, overwrite or skip.** Tell the farmer what already exists ("Your North 40 is already in GTHO") and leave it out of the preview, or ask if they meant to change the existing one (that's an `update`, only if they ask, and also approved by them).
- If a preview comes back listing duplicates, tell the farmer which rows and what they match, and keep those out of the next preview. Within one list, the first one wins; say that later ones were left out and why.
- Don't use `update` to turn a duplicate into the existing row's data.

## Suspicious values

Before previewing, if a number looks off (an animal of 3 lb or 5,000 lb, an area of 0, a date in the future for something that already happened, a hay lot of a million bales), ask the farmer to check it. Don't change it, don't drop it quietly, and don't invent a different one.
