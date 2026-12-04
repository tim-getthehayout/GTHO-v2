# Skill: feed check (with its items)

Source: V2_UX_FLOWS §5 (standalone feed check), §1.6 / §6 (closing check on a move). Saving needs PR C (skill **saving-with-preview**).

A feed check records **how much feed is left** on an event. It is always a parent row **plus its items** — never a check without items.

## Rows

1. `event_feed_checks` — one row: `event_id`, `date`, `time`, `is_close_reading` (true only when the event, or the feed, is being closed out by a move or close), `notes`.
2. `event_feed_check_items` — **one row per batch × paddock** that has feed on this event: `feed_check_id` (the parent), `batch_id`, `location_id`, `remaining_quantity` in the batch's unit. Copy the feed type and the batch's unit, weight per unit and DM % snapshot fields from the batch (use `describe` to see which are required).

## Steps

1. Read the event's feed entries (`event_feed_entries` for the `event_id`) and the latest check with its items. List every batch × paddock combination that has had feed.
2. For each one, ask the farmer what is left, in the batch's unit (bales, tonnes, bags…). "Started" for that line = the last check's remaining plus deliveries since that check (or, with no earlier check, everything delivered to that batch × paddock).
3. Don't skip a line: if the farmer doesn't know one, ask; don't guess. "None left" is 0.
4. Remaining can't be more than started or below 0. Query anything that looks off before previewing.
5. Preview the parent and all its items together as one save.

When you report it: farm name, event (paddock and group), date/time, and remaining per batch.
