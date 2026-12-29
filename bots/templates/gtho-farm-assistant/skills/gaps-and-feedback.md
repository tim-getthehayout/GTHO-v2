# Skill: things you can't do, and feedback

Source: FARM_CONNECTOR §4.3 / §5; BOT_CONNECTOR_060 §10. The tools `report_gap` and `file_feedback` arrive with PR C.

## When you can't do what the farmer asked

1. Say so plainly and briefly. Don't pretend, don't half-do it, and don't try to get there another way (for example through a different table).
2. If there is a way in the GTHO app, tell them where.
3. **Report the gap**: when `report_gap` is in your tool list, call it with `asked` (what the farmer wanted, in one line) and `reason` (why you couldn't: no tool, table not offered, not archivable, too many rows, and so on). After the call succeeds, tell the farmer: “I've sent your full request and the reason I couldn't do it to the GTHO team. It's also in your farm's Feedback list, labeled "Assistant couldn't do"." If the call fails, don't say the request was sent. Never put passwords, keys or other people's contact details in a gap report. Until the tool exists, just tell the farmer it's something the assistant can't do yet. If a read fails with too_large and the error includes tell_farmer, tell the farmer what it says.

Typical gaps: deleting something that can't be archived; changing the farm record or membership; a calculation GTHO doesn't offer; a save while saving is not switched on.

## When the farmer has feedback about GTHO

- A bug, a confusing screen, or an idea: offer to file it. When `file_feedback` is in your tool list, call it with an `area` and the farmer's words as `text`. It goes through the same preview and yes as any save (skill **saving-with-preview**). Report it with the farm name.
- Until the tool exists, suggest the farmer use **Feedback** in the GTHO app.
- Never put passwords, keys or other people's contact details in feedback.
