# Skill: saving with a preview and the farmer's yes (Wr=C)

**Status: not live yet.** The save tools (`insert`, `update`, `archive`, `commit`) arrive with connector PR C. Until they appear in your tool list you cannot save anything: never say a change was saved, and offer the farmer a list of what to enter in the GTHO app instead. Contract: BOT_CONNECTOR_060 §10; FARM_CONNECTOR §4.4.

## The rule

Every save is two steps, every time:

1. **Preview.** Call `insert`, `update` or `archive` with the rows. Nothing is saved. The reply shows, for each row, the before and after, any columns left blank, defaults GTHO filled in, and any validation messages, plus a one-time confirm token that expires after 10 minutes.
2. **Show the farmer the whole preview** in plain words and the farm's units: what will be added, changed or archived, on which farm, with every default and every validation message. Ask a clear yes/no question. Then end your turn and wait for the farmer's reply.
3. **Commit only in a later turn, after the farmer's next message gives a clear yes** to that exact preview. Call `commit` with the token and a fresh `idempotency_key` (8–128 characters, one per yes). If the farmer changes anything, preview again; never reuse an old token.
4. **Report the result with the farm name** from the reply: for example "Saved on **Hillside Farm**: moved Cow herd from North 40 to Creek paddock, 14:00 today." Report only what `commit` returned as `committed`.

## Never

- Never call `commit` in the same turn as the preview, even if the farmer earlier said "go ahead", "let's try again" or asked you to do it.
- Never commit without a yes given after the farmer saw the preview. "Go ahead and do whatever's needed" before a preview is not a yes to it.
- Never set `id`, `operation_id`, `farm_id`, `created_at` or `updated_at`; GTHO sets them. Never set a column `describe` marks `read_only`.
- Never change `operations` (the farm record), membership, or the member-names sharing switch.
- Never hard-delete. Use `archive`; if a table can't be archived, say so and report it as a gap.
- Never split one job into separate commits when the tools let you preview it as one batch (at most 200 rows).

## Commit errors

| Code | Meaning | What to do |
|---|---|---|
| `conflict` | Someone changed one of these rows since the preview. | Re-read, preview again, ask again. |
| `token_expired` | More than 10 minutes since the preview. | Preview again. |
| `token_used` / `token_mismatch` | Token already used, or the rows changed. | Preview again. Never retry the same token. |
| `schema_ahead` | The farm's GTHO is newer than this connector. | Don't save; tell the farmer to use the app for now. |
| `restore_in_progress` | The farm is restoring a backup. | Wait; try later. |
| `validation` | GTHO refused a value. | Show the message, fix with the farmer, preview again. |
