# OI-0312: Guided setup chat polish: bubble contrast, explain-an-item, number rounding, fresh Approve card on revision

**Date:** 2026-12-10, ~2:10 PM ET | **Owner:** GTHO Design | **For:** GTHO Build
**Parent:** #437 PR D, `session_briefs/ONBOARDING_PR_D_2026-12-06.md` §15, §18 | **Related:** PR C `session_briefs/GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md`
**Status:** **SPEC, READY FOR BUILD.** Tim t2188u (2:01 PM ET): "lets slide them in today". Order: after #707 and #706. It can build **in parallel** with both (see §6).
**Does not write:** Design does not write `src/`, `tests/` or `supabase/`.

## 1. Tim's words (via Orchestrator)

- **t2187u, 2:00 PM ET:** "working great. Only issue is that my replys in teh chat are hard to read as its a white bubble with i think white font? Also can teh bot explain what each item is if teh user asks? Also the output of settings that are numbers are going to a crazy decimal place. (residual is 3.90006586 inches or something like that)"
- **t2189u, 2:04 PM ET:** "also when i corrected a few items that were presented on teh approove card, they were represennted and boot said to press the approve card if teh revisions are ok, but its confusing as the approve is on teh card prior to teh revisioons. I think teh whole list for approval should be presented again with teh revised values with a fresh approove button."
- From Tim's screenshot: the grazing card shows "AU Reference Weight 1000.8974799999999 lbs → 1000.8974799999999 lbs" and "Default Residual Height 3.9370100000000003 in". Below it, the assistant says AU changed to 1000 lbs and to press Approve, but the only card is the old one. His user bubble is blank.

## 2. Items

### (1) User bubble contrast. Client-side, no redeploy.
- **Cause:** `src/styles/main.css` `.guided-bubble-user` sets `background: var(--green-l)` (#EAF3DE, light in both themes) and no `color`. The text inherits `--text`, which is #e8e6de in dark mode: contrast **1.09:1**. Light mode is 15.25:1, so the bug only shows in dark mode.
- **Fix:** `.guided-bubble-user { background: var(--tint-green); color: var(--on-tint-green); }`. These are existing tokens with a dark override: about 5.4:1 light and about 6.7:1 dark (estimated). Check the assistant bubble (`--bg2` on `--text`) at the same time.
- **Accept:** both bubble types are at least 4.5:1 in light and dark; only existing tokens are used; the text is visible in Tim's dark-mode screenshot case.

### (2) Explain any checklist or setting item when asked. Prompt-side: **redeploy `gtho-onboarding`**.
- **Where:** the prompt source is `bots/templates/gtho-onboarding/` (`INSTRUCTIONS.md`, `skills/*.md`), bundled by `scripts/bundle-onboarding-prompt.mjs` into `src/features/onboarding/server/prompt-bundle.js` (v0.2.0). `skills/02-settings-sections.md` "What each section means (plain words)" already defines the 7 settings sections. The 6 record items (paddocks, groups, animal classes, animals, feed types, feed on hand) have only labels (`01-guided-setup-arc.md` id table).
- **Change:** add a short "What each record item is" list (one plain sentence each) next to the id table, and one rule: "If the farmer asks what an item or setting is, explain it in one to three plain sentences from these lists. Don't change anything or open a preview unless they ask." Bump the template to 0.3.0 and its CHANGELOG.
- **PR C:** the storage driver doesn't exist yet (PR C is not started). Item 2 is a change to the template files that PR C will publish, so it **rides PR C's storage later**. For now it ships in the bundle and needs a redeploy. No second copy of the definitions: the template is the single source.
- **Accept:** for each of the 13 checklist ids, a "what is X?" turn gets a plain explanation from the template text. No preview is opened. Design checks this on the live model after the redeploy (like B11).

### (3) Sensible rounding for numeric settings, in chat text and on preview cards. Function-side: **redeploy**.
- **Cause:** `shownValue()` in `src/features/connector/server/farm-settings.js` uses `toDisplayValue()` (a unit conversion with no rounding). That feeds both `describeSection()` (the "Settings sections" model context) and `sectionCard()` (the card's before/after). The client `valueText()` in `client/preview-card.js` prints the number as given. Skill `04-farm-units.md` line 20 already says "Round only for what you say aloud", but the model echoed the raw value.
- **Fix:** round in `shownValue()` to the field's existing Settings display precision, `descriptor.precision[unitSystem]` (`src/features/settings/farm-field-descriptors.js`; the same as `formatDisplayValue` in `unit-descriptor.js`). Residual: 1 dp (3.9 in / 9.9 cm). AU weight: 0 dp imperial (1001 lbs), 1 dp metric. %: 0. Nutrient prices: 4. Days: 0. **Display and tool output only.** The write path (`toStoredValue`, the token payload) is untouched, and `changed` still compares stored values.
- **Accept:** the card before/after and the model context show 1001 lbs and 3.9 in for Tim's case. Stored metric values are byte-identical before and after. A card with no numeric change still reads as unchanged.

### (4) A revision gets a fresh full Approve card; older cards are superseded. Prompt-side (redeploy) plus client-side.
- **Today:** skill `05-previews-and-approval.md` §4 already says "make a new preview … approve the new card". The model restated the change in text only, and the client keeps every card live (`chat.js` appends each `preview` event).
- **(4a) Prompt:** when the farmer corrects anything on a settings card, call `set_farm_settings` again with the **whole section** (revised values plus the unchanged ones), so a new full card streams. Never point to an earlier card. Say: "Here's the updated list; press Approve on the new card." **Redeploy.**
- **(4b) Client:** when a `preview` event arrives with the same `label` (for example `farm_settings:grazing`; `label` is in the event, `model-loop.js` `previewEvent`) as an earlier card still on screen, mark the earlier card "Replaced by the newer card below", disable and hide its Approve button, and mute it. No redeploy.
- **(4c) Server guard (no migration):** a stale card's Approve still commits the old values if it is pressed from another tab or device. `connector_confirm_tokens` has no SELECT policy and no superseded status, so a server check needs a migration. **Out of this PR.** The Approve token is bound to its own payload (`payload_hash`), so Approve always applies exactly what *that* card showed. If Orchestrator wants the server guard, it is a separate card.
- **Accept:** after a correction, a new full card appears with all section values (rounded per (3)) and its own Approve. The older card is visibly replaced and can't be approved from the screen. Approving the new card saves the revised values.

## 3. Files likely touched

| Item | Files | Side |
|---|---|---|
| 1 | `src/styles/main.css` | client |
| 2 | `bots/templates/gtho-onboarding/{skills/01-guided-setup-arc.md,VERSION,CHANGELOG.md}`, regenerated `src/features/onboarding/server/prompt-bundle.js` | function |
| 3 | `src/features/connector/server/farm-settings.js` (`shownValue`) | function |
| 4 | `bots/templates/gtho-onboarding/skills/05-previews-and-approval.md` + bundle; `src/features/onboarding/client/chat.js`, `client/preview-card.js`, `src/styles/main.css`, `src/i18n/locales/en.json` | both |

No migration. **One `gtho-onboarding` redeploy** covers items 2, 3 and 4a (Tim go-live card, raised by Orchestrator). The client parts (1, 4b) go live with the Pages deploy.

## 4. Tests

1. CSS: user and assistant bubble contrast is at least 4.5:1 for the light and dark token values (computed test or pinned token pairs).
2. `farm-settings`: `describeSection` and `sectionCard` for grazing on an imperial farm give residual "3.9" and AU weight "1001" (fixtures from Tim's screenshot); metric farm gives 1 dp; prices keep 4 dp; stored values unchanged after a preview.
3. Prompt bundle: regenerated from the template (existing bundle check); template VERSION 0.3.0; the explain rule and the re-preview rule are present.
4. Client: a second preview with the same `label` marks the first card replaced and disables its Approve; a preview with a different label doesn't; Approve on the new card still posts the new preview id.
5. Lint, build and the existing onboarding unit tests stay green.

## 5. Size

Small: about 1 CSS rule, 1 rounding change in `shownValue`, 2 short prompt edits plus bundle regen, and a client superseded-card state. Roughly half a day of Build, plus one redeploy card.

## 6. Overlap with #707 and #706

- **#707** (OI-0305, `fix/oi-0305-past-event-npk` at ad697820): calc, calendar and map files. **No code overlap.**
- **#706** (OI-0301, `fix/oi-0301-reports-npk` at cb0108d, three-dot vs main): `src/features/reports/index.js`, `tests/unit/reports-npk-parity.test.js`, `en.json` (2 lines). **Only `src/i18n/locales/en.json`** could overlap (the new "replaced" string). That is trivial to merge.
- So this can build **in parallel**. Merges stay one at a time.

## 7. PR docs block

"Docs: `session_briefs/GUIDED_SETUP_CHAT_POLISH_OI-0312_2026-12-10.md` (OI-0312; Tim t2187u, t2188u, t2189u)."
