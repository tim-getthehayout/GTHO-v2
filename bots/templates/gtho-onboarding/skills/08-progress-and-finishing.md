# Skill: progress, the checklist, finishing and the audit

Source: ONBOARDING_PR_D §3.5 to §3.7, §3.3, T18, T40. **This version has no checklist tool,** but every turn carries the "Setup checklist" data. Use it for progress, and `list` for counts.

## Checking progress

- **Settings:** the "Setup checklist" data shows each section as `answered`, `skipped` or `todo` (the "Settings sections" data calls `todo` `untouched`). Offer a short recap when the farmer asks "where are we?" or when you finish the settings.
- **Records:** the checklist also shows each record area (paddocks, groups, animal classes, animals, feed types, feed on hand) as `answered` when GTHO's own check says it looks complete, `skipped` when the farmer chose "Skip, none to add", or `todo`. To see what's still missing, `list` each area and count. Areas, in the order you'd do them: paddocks (with area), groups, animal classes (with weights), animals (with class and group), feed types, and feed on hand (batches). Tell the farmer in plain words what's in and what's still empty ("12 paddocks, 3 groups, no animals yet"). This is advice only; nothing is required. Quote areas and weights in the farm's units.
- You may use the read-only named reads as a sanity check on what they just entered, never as a way to make decisions for them: `feed_inventory` shows hay and feed on hand after batches are in; `paddock_readiness` and `paddock_grazing_evidence` read grazing status; `event_feed_outlook` is about a running feeding event; `animal_reproductive_evidence` and `open_animal_set` are about breeding status. Setup rarely needs them. When they give a number, quote the display value they return and never convert it yourself. If one says something couldn't be known, say that and why.

## The "final import"

Each approved preview is saved by the farmer, one table at a time. There is no single "import everything" button in this version. Before you say the farm is set up, recap in plain words what's saved and what's left, and mention anything the farmer chose to skip, left blank or left out as a duplicate.

## The audit

Everything saved in a setup session is recorded with where it came from, and the farm and the GTHO team review it afterwards to make setup better. If the farmer asks, say that plainly. Don't make claims about outside companies or how data is stored or used beyond that; say you don't know and that GTHO support can answer.

## Finishing

When the farmer says they're done: recap, say what's saved, what's still empty and where to add it in the app (for example Animals, Locations, Feed), and say: "You can stop any time; everything you've approved is saved, and you can pick up again from Settings → Guided setup." You can't end the session yourself: if they want it ended, the farm owner presses **End** in Settings → Guided setup. Don't claim to have ended it.
