# Mobile User Management (Member Management sheet) layout fix. Build brief, rev 1, 2026-12-23

**Status:** **READY FOR BUILD** (0 open questions, no Tim decision needed).
**Suggested OI:** `OI-0362` (main `2814ef6d` tops out at `OI-0359`; PR #780 takes `OI-0360` and `OI-0361`).
**Trigger:** Tim `t2605u`, 12:18 PM ET Dec 23, from his phone: "Mobile user management needs to be fixed", with an iPhone screenshot of the Member Management sheet taken at 12:16 PM ET. Relayed by Orchestrator `ask-fdmpcd`.
**Audited against:** canonical `main` `2814ef6d200692de9b3b2bc2d425c7b8fe9dd6ec` (read-only worktree `/workspace/pr779-review-wt`).
**Slot:** right behind PR #780 (`OI-0327` + `OI-0228`), ahead of `#643` Option A.
**Scope:** client-only. CSS plus one label lookup. Zero migrations, zero schema bump, zero edge redeploys, zero auth/RLS/RPC/permission changes.

## 1. What the sheet contains (audit inventory)

All of it is rendered by `src/features/settings/member-management.js` (748 lines). The Settings card that opens it (`src/features/settings/index.js:599-628`) is just a "Manage members (N)" button. The sheet has no tabs. Bot rows are filtered out (`visibleMembers`, lines 27-29). The wrapper is `.sheet-wrap` > `.sheet-panel#member-mgmt-sheet-panel` (`renderMemberSheetMarkup`, lines 738-746).

| Section | Markup | Where |
|---|---|---|
| Title | `h2.wizard-step-title` "Member Management" | lines 54, 57 |
| Member row (shared by active and pending) | `.member-row` > `.member-row-info` (name, detail, badges, and for pending the invite link block) + `.member-row-actions` | lines 216-236 |
| Active member actions (owner/admin viewer, not self, not owner row) | Dev toggle, role `select.auth-select` (inline `max-width:120px`), Edit, Remove | lines 131-140, 195-206, 535-557 |
| Pending invite actions | Dev toggle, Edit, Copy link, Regenerate, Cancel invite | lines 171-193 |
| Dev toggle | `label.member-row-dev-toggle` with an inline style (this is the "narrow box/checkbox" in Tim's screenshot) | lines 132-135 |
| Pending invite link block (#630) | `.member-invite-link` > flex div (readonly `input.auth-input` + Copy) + `.member-row-detail` helper "No email is sent. You must share the invite link yourself (text, your own email, etc.)." | lines 219-222, 656-686 |
| Inline edit form (OI-0120) | `.card` inserted right after the row | lines 380-471 |
| Invite member form | `.card` inserted before Invite member | lines 256-318 |
| Footer | Invite member, Done | lines 238-251 |
| Remove / cancel confirmations | native `window.confirm` | lines 561, 574 |

**Forms are fine at 390px.** I rebuilt the edit and invite forms in the same repro. Their inputs are 301px wide, the role and action `.btn-row`s fit, the helper wraps normally, and there is no horizontal overflow. They need no change, only regression screenshots.

## 2. Root causes

I reproduced the bug with a static copy of the sheet markup plus `main.css` at `2814ef6d`, rendered in headless Chrome. The 390px render matches Tim's screenshot: the email sits on top of the Dev checkbox and the buttons, Cancel invite sits on top of "Invited 19d ago", the link input is a ~26px pill, and the helper text runs one word per line.

| # | Cause | Location |
|---|---|---|
| R1 | `.member-row` is a single non-wrapping flex row (`display: flex; justify-content: space-between; align-items: flex-start; gap: var(--space-3)`). Info and actions always share one line. | `src/styles/main.css:1462-1466` |
| R2 | `.member-row-info { flex: 1; min-width: 0; }`. `flex: 1` means `flex-basis: 0%`, so the info column only gets space left over after the actions take their content width. It can shrink to 0. | `src/styles/main.css:1468` |
| R3 | `.member-row-actions` is `flex: 0 1 auto` with `flex-wrap: wrap` (line 1472), but its flex base size is its **max-content** width, meaning all buttons on one line. For a pending row that is about 350px on desktop and about 303px at 390. Measured `min-content` is only 86px and `max-content` is 303px, so the actions could wrap, but nothing makes them. At phone widths the actions' base size is about the whole row, which leaves the info column 0 to 36px. | `src/styles/main.css:1472` |
| R4 | The text in the collapsed info column (`.member-row-name` line 1469, `.member-row-detail` line 1470) has no wrap or clip rule, so it overflows visibly and paints over the actions. That is the email-over-buttons overlap. "Invited 19d ago" wraps inside a 0px column into a tall strip that Cancel invite covers. | `src/styles/main.css:1469-1470`, markup `member-management.js:216-218` |
| R5 | The invite link input has inline `flex: 1; min-width: 0`, so inside a 0px info column it shrinks to its padding (about 26px, the "pill"). The helper `.member-row-detail` gets width 0 and wraps one word per line (measured height 288px at 390). | `member-management.js:665`, `681-684` |
| R6 | The role badge prints the raw DB value: `[member.role]` gives `team_member`, `owner`, `admin`. | `member-management.js:105` |

Measured info-column width for the pending row (owner / active team member / pending), before the fix:

| Viewport | Panel | Info widths (owner / team / pending) | Pending row |
|---|---|---|---|
| 320 | 294 | 202 / 0 / 0 | broken, and the active team row is broken too |
| 375 | 345 | 252 / 10 / 0 | broken |
| **390** | 359 | 266 / 24 / **0** | **broken (Tim's case)** |
| 430 | 396 | 303 / 61 / 0 | broken |
| 480 | 442 | 349 / 107 / 36 | broken, email overlaps Dev |
| 560 | 515 | 423 / 181 / 109 | broken, email overlaps Dev |
| 640 | 589 | 496 / 254 / 183 | no overlap, but link input cramped |
| 700 | 644 | 551 / 309 / 238 | OK |
| ≥739 (panel capped at 680) | 680 | 587 / 345 / 274 | OK |

So the bug hits every phone width and small tablets/portrait up to about 600px. It is fine from about 700px up.

## 3. Shared-selector and desktop safety

- `.member-list`, `.member-row*`, `.member-invite-link` and `.member-row-dev-toggle` are used **only** by `member-management.js`. A grep of `src/` finds no other user. (`.member-row-detail` is also reused for the invite-form hint inside the same sheet, lines 264-268.)
- `.sheet-panel` (lines 319-334), `.auth-input`, `.btn*`, `.btn-row`, `.card`, `.badge*` and `.auth-select` are shared across the app. **Do not change them.**
- Put every new rule under `#member-mgmt-sheet-panel` and inside `@media (max-width: 699px)`. Widths of 700px and up, including desktop ≥900 and tablets at 700-899 where the panel is 680px, keep today's layout exactly. I checked this in the prototype: at 700 and 1280 the info widths stay 551/309/238 and 587/345/274.
- `tests/fixtures/light-lock-aa2f48bf/main.css.txt` is a frozen baseline compared only against `git show aa2f48bf`. CSS edits do not affect it.

## 4. Locked fix

### 4.1 Layout (CSS only), `src/styles/main.css`, after the member block (after line 1474)

```css
/* OI-0362: stack member rows on narrow screens so the info column is never squeezed to 0. */
@media (max-width: 699px) {
  #member-mgmt-sheet-panel .member-row {
    flex-direction: column;
    align-items: stretch;
    gap: var(--space-2);
  }
  #member-mgmt-sheet-panel .member-row-info { flex: none; width: 100%; }
  #member-mgmt-sheet-panel .member-row-name,
  #member-mgmt-sheet-panel .member-row-detail { overflow-wrap: anywhere; }
  #member-mgmt-sheet-panel .member-row-actions { width: 100%; }
}
```

I prototyped exactly these rules on the repro. Info width becomes the full row: 246px at 320, 311px at 390, 541px at 640, 595px at 699. The link input becomes 191 / 255 / 485 / 540px. There were 0 text/action overlaps and no horizontal panel overflow at 320, 390, 640 or 699. At 700 and 1280 the render is unchanged.

Resulting order inside each row at ≤699px, top to bottom:
1. Name (or pending email), detail line (email, or "Invited X ago"), badges.
2. Pending rows only: invite link input + Copy on one line, then the helper text at full width.
3. Actions on their own line, left-aligned, wrapping as needed: Dev toggle, then (active) role select / Edit / Remove, or (pending) Edit / Copy link / Regenerate / Cancel invite.

No markup change is needed for layout. Keep DOM order and every `data-testid`. Keep the Dev toggle inline style as is.

### 4.2 Plain role labels, `member-management.js:105`

There is no `roleLabel()` helper in `src/`. Plain labels already exist as i18n strings used by the role select and role buttons:
- `members.roleAdmin` = "Admin" (`en.json`)
- `members.roleTeamMember` = "Team Member" (`en.json`)
- There is no Owner string. Add `members.roleOwner` = "Owner".

Locked mapping for the badge text:

| role | badge |
|---|---|
| `owner` | Owner |
| `admin` | Admin |
| `team_member` | Team Member |
| anything else (not expected; bots are filtered) | the raw value, unchanged |

Add a small local `roleLabel(role)` in `member-management.js` that returns `t(...)` for the three known roles. Keep badge classes and colours (`roleBadgeColor`, lines 688-692) unchanged. This label change applies at **all** widths, desktop included, because it is text, not layout.

Leave the status chips as they are: "you", "pending" (lowercase) and "DEV". Tim did not report them, and changing their case is not needed for this fix.

`OI-0228` is about internal ids in UI strings, not role labels, so this is a gap that belongs in this PR.

## 5. Non-goals

- No emailed invites. #630 A is settled: shareable copyable links, no email (`t2595s10209`).
- No `#643` delete logic.
- No backend, RPC, RLS, permission, invite-token or clipboard behaviour changes.
- No change to which actions appear for which role, to confirm dialogs, or to the Dev toggle behaviour (OI-0138).
- No redesign of the edit or invite forms, which already fit at 390px.
- No change to status-chip casing, button sizes or touch targets. (Optional later nit: the link input's inline 12px font can make iOS zoom on focus. Out of scope.)
- No layout change at ≥700px.

## 6. Acceptance criteria

1. At 320, 375, 390 and 430px, with an owner/admin viewer and at least one active team member and one pending invite:
   - Every `.member-row-info` is at least 90% of its `.member-row` content width.
   - No bounding box of `.member-row-name`, `.member-row-detail`, a badge or the invite-link input/hint overlaps any element in `.member-row-actions`.
   - The pending email, "Invited X ago" and the helper text each render on normal lines, not one word per line. The helper is no taller than 3 lines at 390.
   - The invite link input is at least 60% of the row content width, with Copy beside it on the same line.
   - `.sheet-panel` `scrollWidth <= clientWidth`, and `document.documentElement.scrollWidth <= innerWidth`.
2. The inline edit form (pending and active) and the Invite member form still fit at 390px with no horizontal overflow.
3. At 700, 768 and 1280px the row layout is unchanged from `main`: info and actions side by side, same bounding boxes within 1px.
4. Role badges read Owner / Admin / Team Member at all widths. "you", "pending" and "DEV" are unchanged.
5. All existing testids, actions and permissions behave as before. `npm run lint`, `build` and the full unit suite pass. Run the suite in UTC and America/New_York (cheap, and this is a UI change).

## 7. Tests and evidence

Existing tests to extend (none assert layout today):
- `tests/unit/invite.test.js` (pending invite link, Copy, helper text)
- `tests/unit/member-management-edit.test.js` (OI-0120 edit form)
- `tests/unit/bot-connector-060-released.test.js` (member rows, bot rows hidden)
- `tests/e2e/member-edit.spec.js`, `tests/e2e/dev-mode-toggle.spec.js` (need E2E env, so they may skip on the box)

Required:
- New unit test (jsdom) for `roleLabel`: owner→Owner, admin→Admin, team_member→Team Member, unknown→raw. Also assert the rendered badge text.
- New CSS guard unit test, in the style of `tests/unit/safe-area-456.test.js`: the `@media (max-width: 699px)` block exists and scopes `flex-direction: column` to `#member-mgmt-sheet-panel .member-row`, and base `.member-row` / `.sheet-panel` rules are unchanged.
- New Playwright spec (or a standalone capture script, if e2e auth env is missing) that renders the sheet markup with fixture members at 390px and asserts the bounding-box non-overlap, info-width and overflow checks from §6. Use fixture emails like `member@example.com` only.
- Playwright screenshots, **before** (`main` `2814ef6d`) and **after**, at desktop 1280 and iPhone 390, plus a trace:
  1. Populated list: owner + active team member + pending invite with the link and helper visible.
  2. Pending inline edit open.
  3. Active member inline edit open.
  4. Invite member form open.
  5. (If easy) a single-owner sheet with no pending invites.
- Use placeholder emails only in screenshots and docs. Never use a real address from Tim's screenshot.

## 8. Docs

Bundle into the code PR: an `OPEN_ITEMS.md` row and section for `OI-0362` (mobile Member Management layout + plain role badges), a `PROJECT_CHANGELOG.md` entry, and a `PROJECT_STATUS.md` refresh if that is the usual practice. PR body `## Docs` must link this brief: `/workspace/gtho-briefs/MOBILE_USER_MANAGEMENT_2026-12-23.md` (repo path once landed).

## 9. Open questions

None.
