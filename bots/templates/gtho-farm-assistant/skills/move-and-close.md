# Skill: moving a group and closing an event

Source of truth for the order: V2_UX_FLOWS §1.6 (Move wizard save order), §6 (feed transfer) and WINDOW_INTEGRITY_2026-11-17 (windows never outlive their event). Saving needs PR C (skill **saving-with-preview**); until then, give the farmer these steps as a list to enter in the app.

## How GTHO models grazing

- An **event** is one stay of animals on ground (`events`). It has no start date of its own; it is open while it has open windows, and closed when `date_out` is set.
- **Paddock windows** (`event_paddock_windows`) say which paddocks the event used and when: `date_opened` / `time_opened`, `date_closed` / `time_closed`.
- **Group windows** (`event_group_windows`) say which groups were there and when: `date_joined` / `time_joined`, `date_left` / `time_left`, with `head_count` and `avg_weight_kg`.
- A window must never stay open after its event closes, and must never close before it opened.

## First, read what is open

1. Find the source event: the group's open group window (`event_group_windows`, `group_id`, `date_left` is null) gives the `event_id`.
2. Read that event's open paddock windows, open group windows, and feed on it (feed entries and the latest feed check).
3. Work out the mode:
   - **Whole move / close**: every group on the event is leaving (or the farmer is closing the event).
   - **One group leaves, others stay**: only that group's window closes; the event stays open.

## Whole move (all groups leave to a new paddock) — in this order

1. **Closing feed check** on the source event, if it has feed: one `event_feed_checks` row with `is_close_reading = true` and its items (skill **feed-check**). For feed that moves with the animals, the item's remaining is what's left after the move (0 if all of it moves); for feed left behind, the farmer's leftover amount.
2. **Close every open paddock window** on the source event at the move date/time (`date_closed`, `time_closed`). If the farmer gave post-graze readings (residual height, recovery), add a `paddock_observations` row with `type` close for that paddock.
3. **Close every open group window** at the same date/time (`date_left`, `time_left`), with the current `head_count` and `avg_weight_kg` on the closing window.
4. **Close the source event**: set `date_out` / `time_out`.
5. **Open the destination**: a new event with its first paddock window (`date_opened`) and one group window per group (`date_joined`, `head_count`, `avg_weight_kg`) — or, if the farmer is joining an event that is already open, only the new group windows on that event.
6. **Pre-graze reading** for a new pasture destination, if the farmer gave one: `paddock_observations` with `type` open. Not for a corral or dry lot.
7. **Feed that moves** with the animals: a feed entry on the destination event that points back with `source_event_id` (skill **feed-delivery**, "Moved feed").
8. **Strip grazing**, if chosen: set it on the destination's first paddock window.

Times default to the same moment for every close and open in one move unless the farmer says otherwise. The destination's date in defaults to the source's date out.

## One group leaves, others stay

Only step 3 for that group's window, then step 5 (and 6) for the destination. Do **not** do the closing feed check, do not close the paddock windows, do not set `date_out`, and do not move feed: the feed stays with the groups that remain. If this was the last group on the event, it is a whole move — do all the steps.

## Close an event without moving (animals go off the farm, sold, housed elsewhere not tracked)

Steps 1–4 only.

## Before you preview

- One move = one preview with every row above, so the farmer sees the whole job at once.
- Check: every window you open has a date on or after the one you close; nothing is left open on the source event in a whole move; the head count matches the group.
- When you report it, name the farm, the group, from and to, and the date/time.
