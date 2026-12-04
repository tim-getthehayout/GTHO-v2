# GTHO assistant templates

**Owner:** GTHO Design (docs, not code). **Spec:** [FARM_CONNECTOR_2026-11-23.md](../../session_briefs/FARM_CONNECTOR_2026-11-23.md) §4.3, §4.6; [BOT_CONNECTOR_PR_B_2026-12-04.md](../../session_briefs/BOT_CONNECTOR_PR_B_2026-12-04.md) §7 (#562 P5a); tool contract [BOT_CONNECTOR_060_2026-12-03.md](../../session_briefs/BOT_CONNECTOR_060_2026-12-03.md) §10.

These folders hold the shareable Grok Bot templates that a farm adds to its **own** Grok Bot account to work with GTHO through the GTHO connector (`gtho-mcp`). Each template is plain text: the bot's instructions and its skills. The farm then connects the bot to GTHO by following [FARM_SETUP_GUIDE.md](../FARM_SETUP_GUIDE.md).

## Templates

| Folder | Template name | Status |
|---|---|---|
| [`gtho-farm-assistant/`](gtho-farm-assistant/) | GTHO Farm Assistant | v0.1.0 (#562). Read tools are live with #437 PR B; the save skills are written ahead for PR C. |
| `gtho-onboarding/` | GTHO Onboarding | Not written yet. Comes with PR D (#568). |

## Layout of a template folder

```
<template>/
  INSTRUCTIONS.md   the bot's standing instructions (paste into the template's instructions)
  skills/*.md       one skill per file (add each as a skill on the template)
  VERSION           one line, semver
  CHANGELOG.md      one line per version, newest first
```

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
4. Land it as a docs commit (Design). Orchestrator re-shares the template link; bots already made from an older version are updated by hand.

## Who makes the bots

Orchestrator creates the bots itself, with Tim's yes at each phase, using these files as the instructions and skills (FARM_CONNECTOR §4.6 item 4). Templates are shared by link during the test phase, not listed publicly.
