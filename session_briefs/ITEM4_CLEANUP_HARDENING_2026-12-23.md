# Item #4: Cleanup & hardening (OI-0327, OI-0228/#384, #630, #643). Build brief, rev 3, 2026-12-23

**Status:** **ALL FOUR ITEMS LOCKED & READY FOR BUILD** (0 open questions). `#630` Option B brief: `ISSUE_630_INVITE_LANDING_OPTION_B_2026-12-23.md` (`sha256: 90f8423fbd1646064dc037e4821cfbd4db4dbbf1f0167d15d5c05621fa39b9c4`). Held migration `074_invite_landing_rpc.sql` (post-merge: backup + apply + release + dual edge redeploy `gtho-mcp` + `gtho-onboarding`).
**Queue:** Item #4 of Tim's unpaused queue, `t2592u`, Dec 23, 2026, 6:57 AM ET: *"Let's do the young stock and the rest you listed afterwards except for 0221 …"*. Orchestrator lists item 4 as "Cleanup & hardening (OI-0327, OI-0228, #630, #643): zone-unsafe tests, remove internal IDs from UI strings, invite emails not sent, animal delete ignores child rows".
**Inspected:** `/workspace/forgejo-gtho-v2` at `main` `43fcb58ce109a6fbfa114bcf7fb2f79eeb5e4a94`. Read only. No app code edited, nothing committed or pushed. Forgejo's API was not reachable from the box, so the issue text for #630, #643 and #384 comes from a Forgejo issue export saved on the box at 6:53 AM ET today (`/tmp/issues_now.json`). Zone runs used `/workspace/gtho-test/run-pr.sh 43fcb58c…` in 7 zones; logs are in `/workspace/gtho-test/logs/sha-43fcb58ce109/`.
**Schema today:** `src/data/schema-release.js:25` `RELEASED_SCHEMA_VERSION = 72`, `:172` `HELD_SCHEMA_VERSIONS = []`. The latest migration file is `072`. `073_connector_batch_atomics.sql` is reserved by the OI-0355 F1–F3 brief (queue item 2), so any Item 4 migration takes **074 or the next free number**.

---

## 1. Verdict per item

| Item | Live state at `43fcb58c` | Verdict | Migration / redeploy |
|---|---|---|---|
| **OI-0327** zone-unsafe tests | **Still open, partly improved.** Berlin now fails 4 tests in 2 files (was 14 in 5). Sydney fails 18 in 10 files (was 20 in 10), and the set of files changed. UTC, America/New_York, America/Los_Angeles and Pacific/Honolulu pass. | **READY FOR BUILD** (tests only) | None |
| **OI-0228 / #384** internal ids in UI strings | **Partly fixed.** The retro-place "Event #xxxx" strings went away when `retro-place.js` was deleted (`cf179821`, #480, Nov 27). The `store.js` window-closed toast still shows the event id. About 20 more farmer-facing fallbacks show id fragments. | **READY FOR BUILD** (client only) | None |
| **#630** invite emails not sent | **Link-sharing locked** (Tim `t2595s10209`, Dec 23 7:40 AM ET — no emailed invites). **NEW UX scope (`t2596u`):** `renderAuthOverlay()` hardcodes `mode = 'login'` even with `opts.inviteToken`, so invited users land on Log In instead of a clear first-time signup page. | **READY FOR BUILD — Option B locked** (`t2597s10218`, Dec 23 7:41 AM ET; see `ISSUE_630_INVITE_LANDING_OPTION_B_2026-12-23.md`) | Held `074` (then backup + apply + release + dual redeploy) |
| **#643** animal delete ignores child rows | **Still broken, unchanged.** Bare `remove('animals', …)` after a plain confirm. 15 child FKs use NO ACTION, so the server refuses the delete. | **READY FOR BUILD — Option A locked** (Tim `t2595s10209`, Dec 23 7:40 AM ET: refuse delete, explain why, suggest Cull) | None (client only) |

---

## 2. OI-0327: zone-unsafe tests (READY FOR BUILD)

**Fresh whole-suite results at `43fcb58c`:**

| TZ | Result |
|---|---|
| UTC | 549/549 files, 7,303 passed, 1 skipped |
| America/New_York | same, pass |
| America/Los_Angeles | same, pass |
| Pacific/Honolulu | same, pass |
| Europe/Berlin | **4 failed**, 2 files |
| Australia/Sydney | **18 failed**, 10 files |
| Pacific/Kiritimati (UTC+14) | **23 failed**, 10 files |

**Files that still fail (union across zones):**
- `tests/unit/oi-0254-timeline-canvas.test.js`: 3 tests. They read a local-midnight `Date` with `toISOString().slice(0, 10)` (lines 28, 29, 40, 41, 65). East of UTC that gives the previous day.
- `tests/unit/rotation-calendar.test.js`: 1 test, "ISO date anchor centers on that date" (line 155), same `toISOString().slice(0,10)` pattern.
- `tests/unit/manual-group-weights.test.js`: 2 tests. The clock is pinned to `2026-11-10T12:00:00-05:00` (line 27), which is already Nov 11 in Sydney.
- `tests/unit/manual-move-feed-out.test.js`: 1 test, same -05:00 pin (line 18).
- `tests/unit/manual-feed-chart-refresh.test.js`: 3 tests (new since Dec 13).
- `tests/unit/manual-pool-chart-refresh.test.js`: 4 tests (new).
- `tests/unit/features/feed/feed-run-rate-card.test.js`: 1 test. The clock is pinned to `2026-11-17T15:00:00Z` (line 83).
- `tests/unit/oi-0293-lactation.test.js`: 1 test in Sydney, 5 in Kiritimati.
- `tests/unit/oi-0293-lactation-ui.test.js`: 1 test, Sydney only.
- `tests/unit/oi-0353-herd-field-workflow.test.js`: 1 test in Sydney, 2 in Kiritimati (new).
- `tests/unit/calc-examples.test.js`: 1 test, "ANI-LAC: example output matches the function", Kiritimati only (new).

**No longer failing since Dec 13:** `feed-bars-measured-655`, `multi-paddock-forage` and `dmi-chart-context`. They most likely got fixed by the Dec 13–14 calc-primitive commits (`bcb29f9e`, `03f1e29a`, `6f2053ce`), but I did not bisect.

**Build contract:**
1. Change tests only. Do not change `src/`. If a failure turns out to be a real app bug in a non-US zone, stop and report it to Design instead of changing the app.
2. Fix patterns:
   - Read local dates with local getters (`getFullYear`/`getMonth`/`getDate`) or an existing local helper, never `toISOString().slice(0,10)`.
   - Pin "now" with an instant that falls on the intended calendar day in every zone from UTC-12 to UTC+14. For example, pin to local noon with `new Date(2026, 10, 10, 12)` instead of a fixed offset or `Z`.
   - Build fixture timestamps relative to the pinned local day.
3. Do not make a test pass by pinning `process.env.TZ` to one zone. In-test multi-zone loops are fine, following `tests/unit/calc-primitives-time.test.js:24-26`.
4. **Acceptance:** the whole suite passes in UTC, America/New_York, America/Los_Angeles, Pacific/Honolulu, Europe/Berlin, Australia/Sydney and Pacific/Kiritimati.
5. **Follow-up (CI, Step 1 Rule 6):** once green, add a Berlin + Sydney (+ Kiritimati) matrix to the test run so this can't regress. This can be a small separate CI PR. It is not a gate for this PR.

## 3. OI-0228 / #384: internal ids in UI strings (READY FOR BUILD)

**Rule (already locked, OPEN_ITEMS OI-0228):** the UI never shows internal ids. Name events by paddock title, with fallback "another event" (`eventDisplayName`, `src/features/events/window-integrity.js:216-236`; `event.unnamedEvent` = "another event", `en.json:539`). Existing plain fallbacks: `event.unnamedGroup` = "Group" (`en.json:540`), `animal.unnamed` = "Unnamed" (`en.json:1456`), and `assignDamUntagged`/`calvingUntagged` = "untagged …".

**Cited places:**
- `src/data/store.js:924-925`: `closeGroupWindow` toast `${groupName} ended on ${eventLabel} as of ${closeDate}`, where `eventLabel = event.id.slice(0, 8)`. **Still live.** It fires from Remove group (`group-windows.js:225`), the window-integrity close/clamp plan (`window-integrity.js:125`) and state-change splits (`store.js:944`).
- `src/features/events/retro-place.js` "Event #xxxx": **gone**, because the file was deleted in `cf179821`.

**Other farmer-facing id fallbacks found (same rule, include them):**
- Events and locations:
  - `events/index.js:269` event title falls back to `evt.id.slice(0,8)`.
  - `events/index.js:460` location name falls back to `w.locationId.slice(0,8)`.
  - `events/index.js:503` group name falls back to `w.groupId.slice(0,8)`.
  - `events/index.js:684` `openEventLabel` falls back to `w.eventId.slice(0,8)`. It feeds the location picker string at `:897`.
  - `events/wizard-shared.js:301` move-wizard event picker falls back to `evt.id.slice(0,8)`.
  - `events/event-start.js:80,82` `windowLabel` falls back to `paddock ${op.id.slice(0,8)}` / `group ${op.id.slice(0,8)}`.
  - `events/open-cohort.js:129` location name falls back to `locationId.slice(0,8)`.
  - `events/move-wizard.js:526` feed destination option falls back to `id.slice(0,8)`.
- Animals:
  - `health/calving.js:51` dam name falls back to `dam.id.slice(0,8)`.
  - `health/calving.js:158` sire falls back to `A-${b.id.slice(0,5)}`.
  - `health/calving.js:177` AI bull falls back to `AI-${b.id.slice(0,5)}`.
  - `health/bcs.js:31`, `health/heat.js:30`, `health/breeding.js:34,79`, `health/treatment.js:34` and `health/weight.js:33` fall back to `A-${…id.slice(0,5)}`.
  - `animals/cull-sheet.js:106,593,610,694` fall back to `animal.id.slice(0,8)`. The label skips `tagNum`, so an animal with only a tag shows the id **and** its tag.
  - `animals/cull-sheet.js:663` composite label falls back to `a.id.slice(0,8)`.
- Transfer ids:
  - `events/detail.js:837` feed entry rows print `fe.transferId` (a full UUID) plus the raw `fe.kind`.
  - `reports/index.js:214` prints `row.transferId` plus the raw kind.

**Out of scope:** `src/features/dev-mode/**` (developer audit screens that show ids on purpose); `data-testid` values; onboarding tool-turn `preview_hint` (model-facing); v1-migration audit warnings; assistant logs.

**Build contract:**
1. `store.js:924`: use `eventDisplayName(eventId)`. Toast becomes "<group> ended on <paddock names or 'another event'> as of <date>". `store.js` may import from `features/events/window-integrity.js` only if that adds no cycle. Otherwise move `eventDisplayName` to a small shared module. Build picks; either is fine.
2. Event fallbacks use `eventDisplayName` or "another event". Location fallbacks use "another paddock" or the existing "?". Group fallbacks use `t('event.unnamedGroup')`.
3. Animal labels: try `tagNum`, then `name`, then `eid`, then `t('animal.unnamed')`. In the cull sheet, don't repeat the tag when it is already shown as "Tag …" or "(tag)". An AI bull with no name shows "Unnamed".
4. Transfer rows: drop the `transferId`. Show a plain word for the movement instead of the raw `pool_carry` / `pool_removal` code (for example "moved in" / "moved out"; Build proposes the exact words from existing pool strings and Design checks them in review). This follows the Dec 14 farmer-copy rule: labels replace codes.
5. Update `tests/unit/cull-sheet.test.js:68-72`, which currently expects the id slice.

## 4. #630: invite emails not sent (MOSTLY ALREADY FIXED)

**Issue text:** Create Invite "No email is sent … invitees look in their inbox and find nothing (Tim t2011u, Dec 4)". It listed smaller issues too: a blank welcome name, a case-sensitive `claim_pending_invite` email match, and a copy toast that showed even when the copy failed.

**Live state:**
- **Shipped in PR #633 (`17636107`, Dec 4):**
  - The invite form shows the hint "No email is sent. You must share the invite link yourself (text, your own email, etc.)." (`member-management.js:269-270`, `en.json:2584`).
  - The created toast reads "Invite created. Link copied. No email is sent — share the link yourself." (`en.json:2588`).
  - Every pending row shows the full link in a selectable read-only field with Copy (`:217-220`, `:656-685`).
  - `copyInviteUrl` (`:632-646`) toasts success only when the clipboard write resolves, otherwise "Couldn't copy, select the link above."
  - `V2_UX_FLOWS.md` §20.7 (`:2528-2538`) documents link sharing. CP-66 was designed as "shareable URL, no email service".
- **Still open:** `public.claim_pending_invite` matches `WHERE email = p_email` with no `lower()` (`supabase/migrations/060_bot_connector.sql:1100`; the JWT check at `:1092` already uses `lower()`). This only affects the fallback claim by email; the `#invite=` token link does not depend on it. The Dec 4 changelog deferred it to "a later held 065", and 065 was later reused for onboarding.
- **Welcome name:** `getOperationNameForToken` (`src/features/auth/invite-claim.js:232-245`) reads `operation_members` and `operations` directly. Under Mv0 a not-yet-member may get null, which leaves the welcome name blank. Cosmetic only; log it as a follow-up and don't block on it.
- **Email infrastructure:** the app has no invite email path and no `inviteUserByEmail`. The only outbound mail in the repo is `gtho-signup-alert`, which emails Tim through the Brevo API (`supabase/functions/gtho-signup-alert/RUNBOOK.md`). Supabase Auth sends only its own signup and recovery mail. Sending invites would need new code plus mail setup, which is Tim's infrastructure.

**Design recommendation:** keep link-sharing, which is the shipped and documented design, and close #630. Fix the `lower()` leftover as a small held migration (**074+**) only when another migration window is already open, or fold it into one. No edge redeploy.

## 5. #643: animal delete ignores child rows (READY FOR BUILD — Option A locked, Tim `t2595s10209`)

**Live state:**
- `src/features/animals/index.js:2826`: the Edit Animal **Delete** button runs `if (confirm('Delete this animal?')) { remove('animals', existingAnimal.id, 'animals'); animalSheet.close(); }`. It is a hardcoded string; the unused i18n key `animal.confirmDelete` exists at `en.json:1315`. There is no child check and no error message.
- `remove()` (`src/data/store.js:359-370`) deletes the row locally right away and queues a server delete.
- **Server:** `custom-sync.js` `_sendQueuedDelete` (`:446-478`) retries a failed delete on later flushes and drops it after `MAX_RETRIES = 5` (`:29`). It is never dead-lettered. `mergeRemote` (`store.js:724-731`) adds remote rows missing locally, so on a later pull **the animal comes back** with no explanation.
- **Child FKs to `animals(id)`, all plain `REFERENCES` (NO ACTION):**
  - `animal_group_memberships.animal_id` (`003:137`)
  - `animals.dam_id`, `animals.sire_animal_id` (`003:58-59`)
  - `animal_bcs_scores` (`009:127`), `animal_treatments` (`009:163`)
  - `animal_breeding_records.animal_id`, `.sire_animal_id` (`009:202,205`)
  - `animal_heat_records` (`009:243`)
  - `animal_calving_records.dam_id`, `.calf_id`, `.sire_animal_id` (`009:277-280`)
  - `animal_weight_records` (`009:316`)
  - `todos.animal_id` (`011:83`)
  - `animal_notes` (`012:7`)
  - `animal_lactation_periods` (`063:18`, applied Dec 5)
- Any animal ever placed in a group has a membership row, so in practice nearly every real animal's delete is refused by the server.
- Other `remove('animals')` callers are undo paths that delete rows they just created: `split-heads.js:451` and `cull-sheet.js:419`. Leave them alone unless the chosen rule needs it.
- The connector cannot delete (064: "No delete operation (Dl=A)", archive only).
- **Precedent:** groups already refuse Delete when history exists and point to Archive: "This group is on N event(s). Archive instead to preserve history." (`animals/index.js:658,683`; `empty-group-prompt.js:8-9,112`). Animals already have **Cull** (`active=false`, `cull_date`), which keeps history.

**DECISION (Tim `t2595s10209`, Dec 23 2026, 7:40 AM ET, verified in Orchestrator transcript):**
- **Locked: Option A — Block.** Refuse deleting an animal with any child rows or offspring (`animal_group_memberships`, `animals.dam_id`/`sire_animal_id`, `animal_bcs_scores`, `animal_treatments`, `animal_breeding_records` `.animal_id`/`.sire_animal_id`, `animal_heat_records`, `animal_calving_records` `.dam_id`/`.calf_id`/`.sire_animal_id`, `animal_weight_records`, `todos.animal_id`, `animal_notes`, `animal_lactation_periods`). Show a plain message explaining why and suggesting **Cull** to keep its history (follow the group-delete precedent). Replace hardcoded `confirm('Delete this animal?')` with the i18n key (`animal.confirmDelete`). Delete still works for an animal with zero child rows (e.g. added by mistake). Also map a server `23503` FK violation on an animal delete to the same message and restore the row locally (don't retry 5× and silently drop/pull back). Client only, **no migration, no schema bump, no edge redeploy**. Leave undo callers (`split-heads.js:451`, `cull-sheet.js:419`) unchanged.

## 6. PR grouping

1. **PR 4a (READY NOW): OI-0327 + OI-0228.** Tests plus client UI strings, one branch. No migration, no schema change, no edge redeploy. Includes Playwright screenshots of the changed strings (window-closed toast, one animal fallback, event detail transfer row).
2. **#643 (READY NOW, separate PR):** Option A client-only PR (no migration, no schema bump, no edge redeploy). Includes unit tests (0 children allowed, each child table blocked, server `23503` restores row + shows message) and Playwright screenshot of the blocked message.
3. **#630:** link-sharing locked (`t2595s10209`, no emailed invites). First-time invited-user signup landing (`t2596u`) stays open pending Tim `t2597s10218` (Option A client-only vs Option B with farm name + prefilled email + `claim_pending_invite` `lower()` in held `074+`).

## 7. Tests and screenshots

- **OI-0327:** the 7-zone whole-suite acceptance in §2.
- **OI-0228:**
  - Unit tests assert that the window-closed toast text contains the paddock name or "another event" and no 8-hex id.
  - Unit tests for each fallback family: event, location, group, animal, AI bull.
  - Cull label test updated.
  - Transfer rows show no UUID.
  - A guard test that scans rendered strings is optional.
  - Playwright: screenshots at desktop and iPhone 390 widths of the toast, the cull toast for a tag-only animal, and the event detail feed list with a carry/removal row.
- **#643 (ready now):** unit tests for delete with no children (allowed), with each child table (blocked, message shown, nothing removed), and a server `23503` (row restored, message shown, not retried 5×). Playwright screenshot of the blocked message (desktop + iPhone 390).

## 8. Docs bundled in the PR

- **PR 4a:** mark OI-0327 done. Mark OI-0228 done and note that #384 can close. Add a PROJECT_CHANGELOG row. Update the PROJECT_STATUS line if it lists these items. Correct the OI-0228 "Where" lines, since retro-place no longer exists.
- **#630:** record the PR #633 fix and the `lower()` leftover.
- **#643:** record Tim's choice.

## 9. Open questions for Tim

**None — all Item #4 decisions are locked:**
- `OI-0327` + `OI-0228` (`#384`): READY FOR BUILD (PR 4a).
- `#643`: **Option A locked** (`t2595s10209`, Dec 23 7:40 AM ET — refuse delete, explain why, suggest Cull; client-only).
- `#630`: **Link-sharing locked** (`t2595s10209`, no emailed invites) + **Option B locked** (`t2597s10218`, Dec 23 7:41 AM ET — first-time invited-user signup page + farm name + prefilled email + `claim_pending_invite` `lower()` in held migration `074`). Brief: `ISSUE_630_INVITE_LANDING_OPTION_B_2026-12-23.md`.
