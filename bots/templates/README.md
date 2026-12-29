# GTHO assistant templates

**Owner:** GTHO Design (docs, not code). **Spec:** [FARM_CONNECTOR_2026-11-23.md](../../archive/session_briefs/FARM_CONNECTOR_2026-11-23.md) §4.3, §4.6; [BOT_CONNECTOR_PR_B_2026-12-04.md](../../archive/session_briefs/BOT_CONNECTOR_PR_B_2026-12-04.md) §7 (#562 P5a); tool contract [BOT_CONNECTOR_060_2026-12-03.md](../../archive/session_briefs/BOT_CONNECTOR_060_2026-12-03.md) §10.

These folders hold the shareable Grok Bot templates that a farm adds to its **own** Grok Bot account to work with GTHO through the GTHO connector (`gtho-mcp`). Each template is plain text: the bot's instructions and its skills. The farm then connects the bot to GTHO by following [FARM_SETUP_GUIDE.md](../FARM_SETUP_GUIDE.md).

## Templates

| Folder | Template name | Status |
|---|---|---|
| [`gtho-farm-assistant/`](gtho-farm-assistant/) | GTHO Farm Assistant | v0.2.0 (thin; playbook served by gtho-mcp). |
| [`gtho-onboarding/`](gtho-onboarding/) | GTHO Onboarding | v0.2.0 (#568, [ONBOARDING_PR_D_2026-12-06.md](../../session_briefs/ONBOARDING_PR_D_2026-12-06.md) §3.9, §15 ruling 6, §18.4: the assistant speaks first, and never changes its own instructions). A later PR loads landed versions at run time from private Storage ([GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md](../../session_briefs/GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md)); the folder stays the reviewed source. **In-app, not a Grok Bot template:** Build bundles it into the `gtho-onboarding` edge function (`scripts/bundle-onboarding-prompt.mjs`); farms never add it to a bot and it is not shared by link. |

## Layout of a template folder

```
<template>/
  INSTRUCTIONS.md   the bot's standing instructions (paste into the template's instructions)
  skills/*.md       one skill per file (add each as a skill on the template)
  VERSION           one line, semver
  CHANGELOG.md      one line per version, newest first
```

- **gtho-farm-assistant/ from 0.2.0 has no skills.** Its playbook is bots/guides/farm-assistant/.

### `gtho-onboarding/` differs from the Grok Bot templates

- **Bundled, not pasted.** Build's script joins `INSTRUCTIONS.md` and then `skills/*.md` **in filename order** into one prompt, so the skill files carry a two-digit number prefix (`01-…`, `02-…`). Keep the prefixes when adding a skill.
- **The assistant never saves.** The Wr=C rule below becomes: the assistant previews, and only the farmer's Approve in the app saves. The `commit` tool is not on the onboarding surface and the prompt must not name it.
- **Tool names are checked by a test.** The backticked tool names across the bundle must equal the registered onboarding tools (`ONBOARDING_TOOL_NAMES`); a prompt change that adds or drops a tool name fails the build until the tool list matches.
- **Same credential, farm-data and prod-ref rules as below.** The prompt also carries no farm data: it is shared by every farm.

## Rules every template follows (locked)

- **No credentials.** No password, token, key, connector key, authorization id or sign-in link in any file. The connector signs in through GTHO's own approve page; nothing secret ever passes through the template, the chat or the bot.
- **No farm data.** No farm names, people, animals, paddocks, ids or numbers from a real farm. Examples use made-up names ("North 40", "Cow herd").
- **No prod project ref and no prod UUIDs.** Do not paste a Supabase project URL or any real row id. The connector URL is given to the farm at setup time, not stored here.
- **The tools are the source of truth.** Instructions point the bot at `context`, `list_tables` and `describe` rather than copying table lists or column lists that would go stale.
- **Wr=C:** every save is shown to the farmer as a preview and committed only after the farmer's yes.
- **Never claim a save that did not happen.** A save is real only when `commit` returns `committed`.

## Changing a template

1. Edit the files in the template folder.
2. Bump `VERSION` (patch for wording, minor for a new or changed skill, major for a change in how the bot must behave) and add one `CHANGELOG.md` line.
3. Check the change against the tool contract (060 §10) and the current connector PR. A change to the connector's tool names, arguments, envelope or error codes owes a check of these files (DOCS_MAP row `bots/`).
4. Land it as a docs commit (Design). The Farm Assistant playbook lives in bots/guides/farm-assistant/ and reaches every connected assistant from the connector, so a playbook change needs no template re-share. Only a change to the thin 0.2.0 instructions is shared again; bots already made from an older thin version are updated by hand.

## Who makes the bots

Orchestrator creates the bots itself, with Tim's yes at each phase, using these files as the instructions and skills (FARM_CONNECTOR §4.6 item 4). Templates are shared by link during the test phase, not listed publicly.
