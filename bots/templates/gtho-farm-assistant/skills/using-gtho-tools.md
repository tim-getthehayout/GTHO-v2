# Skill: using the GTHO tools

Use this every time you read from GTHO. Contract: BOT_CONNECTOR_060 §10.

## Every call

- Pass `intent` (1–500 characters): one line of what the farmer asked, in their words. Required on every tool, including `context`.
- Every reply is an envelope: `farm` (`operation_id`, `operation_name`, `farms`), `connection` (`label`, `kind`), `schema_version`, `connector_version`, `tool_version`, `call_id`, then `result` or `error`.
- Check `farm.operation_name` is the farm you are talking about. Use that name when you speak about the farm.
- Every call is recorded by GTHO (the intent and the outcome) so the team can see what farmers ask for. Keep intents factual and free of secrets.

## The read tools (live now)

| Tool | Use it for | Arguments besides `intent` |
|---|---|---|
| `context` | Start of every conversation: farm, connection, limits, tables you may use, schema version; member names only if the owner shared them | none |
| `list_tables` | Which tables exist for you, and whether they are writable (later) and archivable | none |
| `describe` | The columns of one table: type, required, unit, plain meaning, and `read_only` (never set it) | `table` |
| `list` | Rows of one table, filtered and paged | `table`, `filters`, `order`, `page_size` (≤ 500), `cursor` |
| `get` | One row by id | `table`, `id` |

### `list` filters

- Each filter is `{column, op, value}`; ops are `eq`, `in` (value is an array), `gte`, `lte`, `is_null` (value `true` or `false`). Filters are ANDed.
- Up to three `order` entries, each `{column, direction: "asc" | "desc"}`.
- If `next_cursor` is not null there are more rows: call again with the same table, filters and order plus `cursor`. Don't change the filters between pages.
- Prefer a tight filter (an `event_id`, a date range, `archived` = false) to paging through a whole table.

### Finding things

- Names to ids: list the table filtered by what you know (for example `locations` for a paddock by name, `groups` for a herd), then use the id in further reads.
- Open (current) things: an open grazing event has paddock windows with `date_closed` empty and group windows with `date_left` empty. Filter with `is_null`.
- Run `describe` before you rely on a column you have not used in this conversation.

## Errors

| Code | What to do |
|---|---|
| `validation` | Fix the arguments (the message says what) and try once more. |
| `table_not_allowed` | That table is not offered to assistants. Don't try other ways to reach it. |
| `not_found` | No such row on this farm. Say so. |
| `rate_limited` | Wait, tell the farmer, try later. |
| `not_connected`, `one_farm_per_account`, `wrong_client`, `connector_gate_closed`, `onboarding_session_ended` | Stop; the connection needs the owner's attention (Settings → Connected assistants). |
| an unknown-tool error | That tool is not live yet. Don't claim it worked. |

## Tables you never get

Farm membership (`operation_members`), sign-in, assistant and log tables, user preferences and release notes are not offered. The farm record (`operations`) is read-only.
