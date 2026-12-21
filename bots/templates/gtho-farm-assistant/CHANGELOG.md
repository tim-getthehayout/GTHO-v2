# GTHO Farm Assistant — changelog

- 0.1.1 — 2026-12-21 — Moving stored feed between sheds or yards is one insert on `batch_moves` with the batch, the place it comes from, the place it goes to, and the quantity. GTHO updates the amounts at both places. Do not also change the balance rows or remaining. If the batch is stored in more than one place, ask which place it comes from. Show the preview summary and save only after the farmer's yes.
- 0.1.0 — 2026-12-04 — First version (#562, #437 PR B). Read tools (`context`, `list_tables`, `describe`, `list`, `get`) are live; the save, gap and feedback skills are written ahead for PR C and tell the bot not to claim any save until those tools exist.
