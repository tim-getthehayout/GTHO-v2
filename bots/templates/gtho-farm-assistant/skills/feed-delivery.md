# Skill: feed delivery (feeding a batch to an event)

Source: V2_UX_FLOWS §4 (feed delivery), §6 (moved feed); batch balances by location (#594). Saving needs PR C (skill **saving-with-preview**).

## Feeding out from a batch

1. Find the **event** being fed (the group's open event) and, if it has more than one open paddock window, ask which paddock got the feed.
2. Find the **batch** by name and feed type (`batches`, not archived). If the batch is stored in more than one place (`batch_location_balances` has more than one row with quantity above 0), ask **where it was taken from**.
3. Quantity is positive, in the **batch's unit**. Check it is not more than what is left at that place.
4. Rows, in one preview:
   1. `event_feed_entries` — `event_id`, `batch_id`, `location_id` (the paddock that got it), `source_location_id` (where it came from, when the batch has places), `date`, `time`, `quantity`, `entry_type` delivery, plus the feed type and unit/weight/DM snapshot fields from the batch (use `describe`).
   2. The batch's stock goes down by the same quantity: the `batch_location_balances` row for that place, and the batch's `remaining` (which is the sum of its places when it has any).
5. Report: farm name, batch, quantity with unit, event/paddock, date/time.

## Moved feed (feed that goes with the animals on a move)

Part of **move-and-close** step 7: a feed entry on the destination event, same batch, paddock = the destination paddock, quantity = the amount moved, `source_event_id` = the event it came from. It is not a new delivery from stock; the batch's stock does not go down again.

## Not this skill

- Moving stored feed between sheds or yards without feeding it: that is one `insert` on `batch_moves` with the batch, the place it comes from, the place it goes to, and the quantity. GTHO updates the amounts at both places. Do not also change `batch_location_balances` or `remaining`. If the batch is stored in more than one place, ask which place it comes from. Show the preview summary, end your turn, and save only in a later turn after the farmer's yes.
- Correcting the size of a batch: that is a batch adjustment with a reason.
