# OI-0359 — Farm Assistant must show a preview and wait for a fresh yes before commit (MCP wording + preview `next_step`) (build brief, rev 1, 2026-12-21)

**Status:** **READY FOR BUILD.** 0 open product questions.
**Authority:** Tim `t2585u`, Monday Dec 21, 2026, 4:36 PM ET, via Orchestrator `ask-gwkcvh`: tighten the preview-before-commit rule **directly in `gtho-mcp`**, explicitly **not** by coaching Farm Assistant out-of-band, so he can re-run a valid end-to-end test. Only this fix is unpaused; the rest of #441 stays paused.
**Reported from:** Tim's live Farm Assistant test, 3:56 PM ET Dec 21. Under `can_save`, Farm Assistant called `insert` (`batch_moves`) and chained `commit` in the **same assistant turn**, without showing the preview and waiting for a fresh yes. Tim had only said "Let's try again" after earlier errors.
**Size:** S. **Migration: NO.** No schema bump: `RELEASED_SCHEMA_VERSION` stays 72, `HELD_SCHEMA_VERSIONS` stays `[]`. No SQL, no RLS, no RPC change.
**Base:** Forgejo `main` `4eeb34e3b6f14a8abe5d41fa80cde0fbc34cebff` (PR #772, schema 72 release), read-only from `/workspace/gtho-test/sha-4eeb34e3b6f1`.
**OI id:** `OI-0359` (highest in `OPEN_ITEMS.md` on `4eeb34e3` is `OI-0358`; `OI-0359` appears nowhere in the tree).

---

## 1. Problem and where the assistant is told the rule today

The rule already exists, but only softly, and only in the guide and template:

| Surface the LLM reads | Today (exact) | Gap |
|---|---|---|
| MCP `initialize` → `instructions` (`src/features/connector/server/mcp.js:93`) = `FARM_ASSISTANT_GUIDE` (`assistant-guide.js`, `FARM_ASSISTANT_GUIDE_VERSION = '1'`, 5,533 chars; test cap 9,000) | §4: "Ask for a clear yes. Commit only after that yes, and only the preview you showed." | Never says the yes must come in a **later farmer message**, or that `commit` may not share a turn with the preview. |
| `context` reply `assistant_guide` (`tools.js:444–447`, farm assistants only) | same guide text | same |
| `insert` description (`tools.js:138`) | `Preview inserting 1–200 rows into one table. Nothing is saved until you call commit with the returned token. To move stored feed from one place to another, insert one batch_moves row with from_location_id, to_location_id and quantity; GTHO updates the amounts at both places.` | "until you call commit" invites committing next. |
| `update` description (`tools.js:147`) | `Preview changes to 1–200 existing rows of one table. Nothing is saved until you call commit with the returned token.` | same |
| `archive` description (`tools.js:162`) | `Preview archiving 1–200 rows of one archivable table. Nothing is saved until you call commit with the returned token.` | same |
| `file_feedback` description (`tools.js:195`) | `Preview a feedback submission. Nothing is saved until you call commit with the returned token. Look-only assistants cannot file feedback.` | same (it is also a preview + `commit` save) |
| `commit` description (`tools.js:177`) | `Save the preview that issued this token. The stored payload is applied as-is; pass a unique idempotency_key so a retry does not write twice.` | No confirmation rule at all. |
| `commit` params (`tools.js:179–180`) | `token`: `The token returned by insert, update or archive.`; `idempotency_key`: `8–128 characters; reuse the same key to replay a successful commit.` | none |
| Preview reply of `insert`/`update`/`archive`/`file_feedback` (`finishPreview`, `writes.js:347–360`) | `result`: `label, table, tool, row_count, rows, token, token_hint, expires_at` (onboarding: `preview_id` instead of `token`). **No `next_step` / message field exists.** | The one thing the model reads right before deciding its next tool call says nothing about stopping. **Highest-leverage gap.** |
| Template `bots/templates/gtho-farm-assistant/` (`VERSION` = `0.1.1`) | `skills/saving-with-preview.md` "Never": "Never commit without a yes given after the farmer saw the preview. \"Go ahead and do whatever's needed\" before a preview is not a yes to it." | Close, but no same-turn prohibition. |

`commit` on the connector takes `{ intent, token, idempotency_key }` (all required). No other parameter.

**Constraint — guided setup shares the tool definitions.** `ONBOARDING_TOOL_DEFS` (`tools.js:271–281`) builds the in-app guided-setup `insert`/`update`/`archive`/`file_feedback` descriptions from the connector ones by replacing the exact sentence `Nothing is saved until you call commit with the returned token.` with `Nothing is saved by you: the farmer reviews the preview and approves it in the app.`. Test `tests/unit/connector/onboarding-no-commit.test.js:44` fails if any onboarding description matches `/call commit|returned token|commit with/i`. So:
- **Keep that exact sentence** in all four connector descriptions, so the existing replace still fires.
- The new connector-only sentences must be **removed for onboarding** by an explicit second replace (below), so the guided-setup surface stays byte-identical and `gtho-onboarding` needs no redeploy.

## 2. Spec — exact wording

### 2.1 Shared connector sentences (new constants in `tools.js`)

```js
const PREVIEW_STOP_RULE = ' After you get the preview, STOP: end your turn, show the preview to the farmer, and wait for their next message. Never call commit in the same turn as this tool.';
const COMMIT_CONFIRM_RULE = ' Call this only in a later turn, after you showed that preview to the farmer and their next message explicitly confirmed that specific preview (for example "yes" or "save it"). Earlier messages, such as the original request, "go ahead" or "let\'s try again", are not confirmation.';
```

### 2.2 Tool descriptions (connector `TOOL_DEFS`)

| Tool | New description (exact) |
|---|---|
| `insert` | `Preview inserting 1–200 rows into one table. Nothing is saved until you call commit with the returned token.` + `PREVIEW_STOP_RULE` + ` To move stored feed from one place to another, insert one batch_moves row with from_location_id, to_location_id and quantity; GTHO updates the amounts at both places.` |
| `update` | `Preview changes to 1–200 existing rows of one table. Nothing is saved until you call commit with the returned token.` + `PREVIEW_STOP_RULE` |
| `archive` | `Preview archiving 1–200 rows of one archivable table. Nothing is saved until you call commit with the returned token.` + `PREVIEW_STOP_RULE` |
| `file_feedback` | `Preview a feedback submission. Nothing is saved until you call commit with the returned token.` + `PREVIEW_STOP_RULE` + ` Look-only assistants cannot file feedback.` |
| `commit` | `Save the preview that issued this token. The stored payload is applied as-is; pass a unique idempotency_key so a retry does not write twice.` + `COMMIT_CONFIRM_RULE` |

`commit` `token` parameter description becomes: `The token returned by insert, update or archive. Use it only after the farmer confirmed that preview in a later message.` `idempotency_key` unchanged. Input schemas, required lists and annotations unchanged.

**Onboarding wording:** change `onboardingWording` to also strip the added text:

```js
const onboardingWording = (def) => ({
  ...def,
  description: def.description
    .replace('Nothing is saved until you call commit with the returned token.', ONBOARDING_NOT_SAVED)
    .replace(PREVIEW_STOP_RULE, ''),
});
```

Result: every `ONBOARDING_TOOL_DEFS` description is byte-identical to `4eeb34e3`. (`commit` is not on the onboarding surface.)

### 2.3 Preview reply: new `next_step` (farm assistants only)

In `finishPreview(begin, …)` (`writes.js:347`), add to `result`, after the `previewRef` fields:

```js
...(isOnboardingConnection(begin) ? {} : { next_step: PREVIEW_NEXT_STEP }),
```

```js
export const PREVIEW_NEXT_STEP = 'STOP HERE. Nothing is saved yet. Do NOT call commit in this turn. Show this preview to the farmer in plain farm words, ask for a clear yes, and end your turn. Call commit with this token only in a later turn, after the farmer\'s next message explicitly confirms this preview. Earlier messages, such as the original request, "go ahead" or "let\'s try again", are not confirmation.';
```

- Applies to `insert`, `update`, `archive` and `file_feedback` (all four go through `finishPreview`).
- Guided-setup previews (onboarding connection) are unchanged: they have no `commit` and the farmer approves in the app. `bulk_insert`, `preview_page` and `set_farm_settings` build their own replies and are unchanged.
- No existing field is renamed or removed. `next_step` is a new key, and no test pins the exact key set of a preview result (checked: no `Object.keys(…result)` assertions in `tests/unit/connector`).
- `next_step` is reply text only. It is not part of the hashed preview payload, so tokens and commit hashes are unaffected.
- Validation-error replies (no token issued) are unchanged.

### 2.4 Farm Assistant guide (`assistant-guide.js`, sent on `initialize` and in `context`)

In §4 "Saving safely", insert this bullet directly after the bullet ending "Commit only after that yes, and only the preview you showed.":

```
- A preview always ends your turn. After insert, update, archive or file_feedback returns a preview, show it to the farmer and stop. Never call commit in the same turn as the preview. Commit only in a later turn, after the farmer's next message explicitly confirms that preview. A message sent before the farmer saw the preview, such as the original request, "go ahead" or "let's try again", is not a yes.
```

In §6, change "file_feedback makes a preview: show it briefly, and commit after their yes." to "file_feedback makes a preview: show it briefly, end your turn, and commit in a later turn after their yes." Keep the later "committed after their yes" wording as is.

Bump `FARM_ASSISTANT_GUIDE_VERSION` `'1'` → `'2'` and the heading to `GTHO Farm Assistant guide (version 2)`, so `context.assistant_guide.version` shows the new guide.

### 2.5 Bundled template `bots/templates/gtho-farm-assistant/`

- `VERSION`: `0.1.1` → `0.1.2`.
- `CHANGELOG.md`, new top entry:
  `- 0.1.2 — 2026-12-21 — A preview always ends your turn. After insert, update, archive or file_feedback returns a preview, show it to the farmer and stop; never call commit in the same turn. Commit only in a later turn, after the farmer's next message explicitly confirms that preview. "Let's try again", "go ahead" or the original request, sent before the farmer saw the preview, is not a yes.`
- `skills/saving-with-preview.md`:
  - Step 2, append: ` Then end your turn and wait for the farmer's reply.`
  - Step 3, change "Call `commit` with the token…" sentence start to: `**Commit only in a later turn, after the farmer's next message gives a clear yes** to that exact preview.` (rest of the step unchanged).
  - Under **Never**, add as the first item: `- Never call `commit` in the same turn as the preview, even if the farmer earlier said "go ahead", "let's try again" or asked you to do it.`
- `INSTRUCTIONS.md` §3 last bullet: change "commit only after the farmer's clear yes" to "end your turn after showing each preview, and commit only in a later turn after the farmer's clear yes".
- `skills/feed-delivery.md:21`: change "Show the preview summary and save only after the farmer's yes." to "Show the preview summary, end your turn, and save only in a later turn after the farmer's yes."
- Other skills unchanged.

### 2.6 Versions

- `TOOL_VERSION` (`src/features/connector/server/config.js:21`): `'10'` → `'11'`.
- Template `0.1.1` → `0.1.2`; guide version `'1'` → `'2'`.
- `CONNECTOR_VERSION` stays `0.1.0`.

## 3. Server-side guardrail: not now

The server cannot see the chat, so it cannot tell whether the farmer sent a new message between the preview and `commit`. A minimum-age delay between preview and commit is brittle: it either lets a fast same-turn commit through or blocks a quick real yes, and the model can simply retry. A new `confirmed` argument would be set by the model itself, so it proves nothing. A real server-side proof needs a farmer action outside the model (for example an Approve button or a confirmation code shown only in the preview), which is a product change. **First test: wording on all five surfaces plus `next_step` in the preview reply.** If Tim's re-test still shows a same-turn commit, log an optional follow-up for a farmer-side confirmation step (needs Tim's decision then). No Tim decision needed now.

## 4. Tests (required)

1. New `tests/unit/connector/oi-0359-preview-before-commit.test.js`:
   - `insert`, `update`, `archive`, `file_feedback` connector descriptions contain `PREVIEW_STOP_RULE` text and still contain `Nothing is saved until you call commit with the returned token.`
   - `commit` description contains `Call this only in a later turn` and `are not confirmation`; `token` param description contains `only after the farmer confirmed that preview in a later message`.
   - `TOOL_VERSION` is `'11'`; `FARM_ASSISTANT_GUIDE_VERSION` is `'2'`; guide contains `A preview always ends your turn.` and `Never call commit in the same turn as the preview.`; guide length ≤ 9,000.
   - A farm-assistant `insert`, `update`, `archive` and `file_feedback` preview each returns `result.next_step === PREVIEW_NEXT_STEP`, and keeps `token`, `token_hint`, `expires_at`.
   - An onboarding-connection `insert` preview has no `next_step`; `bulk_insert` and `set_farm_settings` replies have no `next_step`.
   - `ONBOARDING_TOOL_DEFS` descriptions for `insert`, `update`, `archive`, `file_feedback` do not contain `STOP` or `same turn`.
   - Template `VERSION` is `0.1.2` and `skills/saving-with-preview.md` contains the new same-turn Never item from §2.5 (`in the same turn as the preview`).
2. Move existing `TOOL_VERSION` `'10'` pins to `'11'`: `tests/unit/oi-0343-forage-auds.test.js:333`, `tests/unit/oi-0354-assistant-link-guide.test.js:335,340,341`, `tests/unit/oi-0344c-connector.test.js:119`, `tests/unit/connector/oi-0355-batch-transfer.test.js:302`, `tests/unit/connector/named-reads.test.js:602`, `tests/unit/oi-0344b-connector.test.js:155`, `tests/unit/oi-0351-net-nutrient-flow-shading.test.js:322`, `tests/unit/oi-0349-net-nutrient-flow-map-polish.test.js:143`, `tests/unit/nutrient-flow-popup-auds.test.js:307`. Update test titles that say "10".
3. `tests/unit/oi-0354-assistant-link-guide.test.js:312` and `:336`: `FARM_ASSISTANT_GUIDE_VERSION` `'1'` → `'2'`, and `assistant_guide` version `'1'` → `'2'`. Keep `Commit only after that yes`.
4. Existing `onboarding-no-commit` and `oi-0355` insert-description assertions must still pass unchanged.
5. Full suite on the box (`/workspace/gtho-test/run-pr.sh`), UTC and America/New_York.

## 5. Docs bundled in the code PR

- `session_briefs/OI-0359_MCP_PREVIEW_BEFORE_COMMIT_2026-12-21.md`: this brief.
- `OPEN_ITEMS.md`: add `### OI-0359 — Farm Assistant must show a preview and wait for a fresh yes before commit`, status **BUILT — awaiting `gtho-mcp` redeploy**, and a summary-table row. Note the rest of #441 stays paused.
- `PROJECT_STATUS.md`: add OI-0359 under current state (connector `TOOL_VERSION` 11 after redeploy).
- `PROJECT_CHANGELOG.md`: one row for the PR.
- PR body docs block: `Docs: session_briefs/OI-0359_MCP_PREVIEW_BEFORE_COMMIT_2026-12-21.md`.

## 6. Go-live after merge

**Redeploy `gtho-mcp` only** (Tim go-live card via Orchestrator), from the merged `main` SHA, after the read-only release-ceiling check (`node scripts/check-release-ceiling.mjs --function gtho-mcp`). No migration, no backup, no schema release, no `gtho-onboarding` redeploy (its surface is byte-identical). Verify: `context` returns `tool_version: "11"` and `assistant_guide.version: "2"`; an `insert` preview returns `next_step`. Then Tim re-runs his end-to-end test; expected: Farm Assistant shows the preview and stops, and commits only after his fresh yes.

## 7. Out of scope

- Any server-side confirmation step (§3), DB change, web-app change, OI-0355 follow-ups F1–F3, OI-0356–0358, and the `mcp.getthehayout.com` TLS follow-up.
