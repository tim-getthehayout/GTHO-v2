# OI-0325: Guided setup chat in the menu while setup is open (side panel, navigate while you chat)

**Date:** 2026-12-13, ~4:40 PM ET | **Owner:** GTHO Design | **For:** GTHO Build
**Parent:** #437 PR D, `session_briefs/ONBOARDING_PR_D_2026-12-06.md` §15, §18 | **Related:** `ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md` ("Dec 13 ruling" R1-R8), OI-0312, OI-0323
**Status:** **SPEC, READY FOR BUILD.** Tim answered both §4 questions on card t2320s9232 (4:46 PM ET Dec 13), both **A**, matching the recommended defaults (§4). Order: **after OI-0309 A** (Orchestrator). It is client only, so it can queue anywhere after that.
**Does not write:** Design does not write `src/`, `tests/` or `supabase/`.
**Code read at:** `origin/main` `4963b9b1` (driver 0.4.1 merged). This branch was cut on `4963b9b1`. The non-prompt `src/` files cited here are identical to `e097a225` (corrected 2026-12-13; the header first named `e097a225` as the cut point).

## 1. Tim's words (via Orchestrator)

- **t2314u, 4:28 PM ET Dec 13:** "ok need to make a UI change on teh setup wizard. While a new user is still setting up, lets add a menu item for the guided setup chat. this will allow them too chat while alsoo navigating back and forth in teh app to check things. Riight now the full screen is very clunky. Once setup is done this menu item disappears. Perhaps put it at the very top and bold it oor something to make it distinct?"

Goal in one line: a bold "Guided setup" item at the top of the menu, shown only while setup is open, that opens the chat in a **side panel** (desktop) or a **slide-up sheet** (phone) that stays alive while the farmer moves around the app.

## 2. How it works today (code facts)

- **The chat is a full-screen modal over everything.** `openGuidedChat` (`src/features/onboarding/client/chat.js:36-59`) builds a `div` on `document.body` with `role="dialog" aria-modal="true"` (line ~50), styled `position: fixed; inset: 0; z-index: 1000` (`src/styles/main.css:4912-4915`). It covers the header, sidebar and bottom nav, so the farmer cannot look at the app while chatting. That is the "clunky" Tim means.
- **It survives route changes but nobody can use that.** The router clears only `<main>` (`src/ui/router.js:28-58`), so the overlay stays mounted on navigation; the only way to move is "Leave for now", which **destroys** the instance (`chat.js:53`, closure state). The in-chat cards (Approve / Skip section) live only in that DOM, so closing loses them. History is text only (`server/handler.js:649-703` reads user and assistant turns, 200 max; `client/api.js:127-143`), which is why `chat.js:371-400` shows the "cards are gone" note on reopen.
- **No duplicate-open guard.** Each entry point calls `openGuidedChat` and builds a new overlay (`chat.js:36-59`).
- **Three entry points today:** (1) the post-bootstrap hand-off, `src/main.js:388-396` (inside the bootstrap flow, `349-408`); (2) the dashboard card Continue, `client/setup-card.js:21-79` (card shows only on `show_prompt`: owner, open, **never closed**, `server/handler.js:681-703`, Tim t2211u); (3) Settings "Guided setup", `client/guided-settings.js:30-117` (everyone sees the checklist; only the owner sees Start / Continue / Set up again). No menu entry exists.
- **Menu components.** Desktop sidebar (≥900px, `main.css:350-398`, grid `220px 1fr`): `sidebarNavItem` list in `src/ui/header.js:64-76` (Dashboard first, Feedback last). Phone: a fixed 6-item bottom nav, **full** (`header.js:740-769`, `main.css:2089-2156`, max-width 480px, z 100) plus a top `header-sub-row` strip of small buttons (Feedback, Get Help, Assistant), right-aligned (`header.js:~136-153`). Show/hide of an always-present item uses the `hidden` attribute (pattern: `milkNavItem`, `header.js:824-856`). Field mode hides sidebar and bottom nav (`main.css:1717-1718`).
- **z-index scale:** header 50, pwa update bar 90, sheets and bottom nav 100, auth 500, chat overlay 1000 (`main.css:300-305, 2157-2168, 4912-4915`).
- **The setup state is already on the server.** The `setup` reply (`handler.js:681-703`, `client/api.js:68-74, 104-107`) carries `status` (`not_started`, `in_progress`, `completed`, `dismissed`; open = the first two), `role`, `enabled`, `assistant_ready`, `show_prompt`, `can_start`, `session_active`, `can_finish`, `can_dismiss`, `can_reopen` and `progress {done,total}` (7 settings sections plus 6 data areas). Farms created before the cutover read `completed` (`server/setup-lifecycle.js:104-110`). **No migration and no function change is needed.** Caution: `setup` reads all the data-area tables (`setup-lifecycle.js:116-205`), so do **not** call it on every route change.
- **Sign-out and account switch:** `logout` and `clearLocalUserData` (`src/features/auth/session.js:229-241`, `src/data/cache-scope.js:41-59`) wipe `gtho_v2_*` keys; `onAuthChange` clears only `#app` (`src/main.js:137-157`), so a body-level overlay would outlive an account switch today. The new host must not.
- **Q-P1 (OI-0323 R7, Tim-approved, not built):** on opening the chat with an existing transcript, show the current section's card with saved values. The kickoff today runs on an empty transcript only (`chat.js:395`).

## 3. Design rulings

**R1. Who sees the item, and when (rule).** The item is shown when **all** are true: the signed-in person is the farm **owner** (role from `setup.role`, same source as the Settings card, `src/features/settings/index.js:94`); `setup.enabled` and `setup.assistant_ready`; `setup.status` is `not_started` or `in_progress`; and (`can_start` or `session_active`). Everyone else (members, finished, dismissed, pre-cutover farms, assistant off) sees **nothing**: no item, no panel. Field mode shows no item. "Setup done" means: the owner pressed **Finish setup** or **Don't show this again** (default; Q-M1). The item disappears **live** when either succeeds (no reload), on every screen.
- **Farms that never started but have data** (created after the cutover without using guided setup): they see the item, exactly as they already see the dashboard card (`handler.js:690-691`). The panel carries its own "Don't show this again" (R5) so there is a way out.

**R2. Placement and style.**
- **Desktop (≥900px):** first row of the sidebar nav, above Dashboard (`header.js:64`), separated by a thin divider below it. Bold (700), solid accent fill (solid-brand-fill pair already allowed by the dark-mode guard, white text on a BRAND_FILLS colour, `tests/unit/dark-mode-surfaces-guard.test.js:304-317`; no new colours, OI-0316), so it cannot be mistaken for the active-tab tint. Label **"Guided setup"**, with the muted second line **"3 of 13"** (`setup.progress`) when known. A small dot appears when the assistant spoke while the panel was hidden.
- **Phone:** the same label as the **first button of the top `header-sub-row`**, left-aligned (the row's other buttons stay right-aligned), same bold accent style, "Guided setup · 3 of 13". The bottom nav is full and is **not touched**.
- Always in the DOM, toggled with `hidden` (the `milkNavItem` pattern). It is a `button` with `aria-expanded` and `aria-controls`.

**R3. Presentation.**
- **Desktop ≥1100px: docked right panel, 380px wide, pushes the content** (`body.setup-chat-docked #app { margin-right: 380px }`, panel `position: fixed; top 0; bottom 0; right 0; z-index 95`). The farmer sees the app and the chat side by side.
- **Desktop 900-1099px:** same panel, **overlaying** the right 380px (no push; the content stays scrollable on the left).
- **Phone (<900px):** a **full-height sheet** from the top of the screen down to the top of the bottom nav, z 95, so the bottom nav stays tappable. **Tapping any bottom tab, or any in-app link, minimizes the sheet** (keeps it alive) and shows the app screen; the top "Guided setup" button brings it back. There is no split screen on a phone.
- **Full screen remains as a toggle** inside the panel header ("Full screen" / "Back to side panel"), mapping to today's overlay look (z 1000, `aria-modal`). Remembered per tab (`sessionStorage`). Escape in full screen goes back to the panel. The docked panel is **not** modal: `role="region"` with a label, no focus trap.
- **Header buttons:** Full screen toggle, and **Hide** (replaces "Leave for now", `chat.js:53`). Hide keeps the conversation.
- The hand-off after bootstrap (`main.js:388-396`) opens the **panel**, not full screen.
- Sheets (z 100) and pickers (z 500) opened from inside a card appear above the panel.

**R4. Persistence across navigation (one live chat per tab).**
- A single module-level **setup chat host** (new, `src/features/onboarding/client/setup-chat-host.js`) owns one chat instance, created lazily on the first open. All three entry points call `host.open()` instead of `openGuidedChat`; opening when the instance exists just reveals it (this fixes the duplicate-overlay gap).
- Hide, minimize, route changes and mode switches only toggle visibility; **the instance, in-flight stream (SSE keeps reading while hidden, `chat.js:198-243`), typed text and any open Approve / Skip card all survive.**
- The host is torn down on sign-out, account switch and reload (hook the same events as `src/main.js:137-157` and `clearLocalUserData`), and when the owner finishes or dismisses.
- **Reload or a new tab:** the instance is rebuilt from the saved text history; cards are not stored, so Q-P1 re-shows the current section's card. (Today's "cards are gone" note stays for the cases Q-P1 does not cover.)
- **Unread dot:** set when an assistant message completes while the panel is hidden; cleared on show.

**R5. Finish and Don't show this again live in the panel too.** The existing Finish control (`client/setup-checklist.js:71`, `renderFinishControl`, shown when `can_finish` / `offer_finish`) stays. Add a quiet **"Don't show this again"** link in the panel footer (owner, status open) using the same action and the same inline confirm as the dashboard card. Because the item now also disappears, the confirm text names the dashboard and menu, for example "Stop showing setup on your dashboard and menu? Your progress is kept, and you can open guided setup again any time from Settings." (`src/i18n/locales/en.json:946` `dismissConfirm`; also change the status label at `:960`, "Hidden from dashboard", to "Hidden from dashboard and menu"). Updated 2026-12-13: the copy reads "your dashboard and menu" / "Hidden from dashboard and menu".

**R6. Live state, cheap reads.** A small store (in the host module) holds the setup flags. It reads `api.setup` **once at paint** (the dashboard card reuses that result instead of a second call), and again after: card Approve or Skip, session start or end, Finish, Dismiss, Settings relaunch, and when the tab becomes visible after 5+ minutes hidden. **Never on route change.** Header, dashboard card and Settings subscribe to the store. If the read fails or the device is offline at paint, the item stays hidden; if the device goes offline after it was shown, it stays and the panel shows the existing offline note (`chat.js:66-70`).

**R7. Q-P1 resume trigger.** Resume fires **once per chat instance, on the first open after the instance is created with a non-empty transcript** (reload, new tab, or first open of the day), never on route change, Hide / Show, minimize, mode switch or a second open of the same live instance. Put the hook where the kickoff is (`chat.js:395`: kickoff when the transcript is empty, resume when it is not). Because there is one instance per tab, OI-0323 R7's "quick reopen shows no second card" test passes in the same tab by construction; the server-side guard for two tabs stays in OI-0323. If Q-P1 ships **before** this: it will resume on every reopen of the old overlay, which this item then reduces to once per load. No ordering dependency either way.

**R8. Settings keeps working unchanged.** Settings → Guided setup (Start / Continue / Set up again) and the dashboard Continue card keep their rules (including "dashboard card never returns after a close or a relaunch", t2211u) and now open the panel through the host.

**R9. Relaunch for existing and finished users.** "Set up again" from Settings flips the farm back to open (`can_reopen`), so under R1 the item appears (Q-M2 default: yes) and stays until the owner presses Finish or Don't show this again. The dashboard card does **not** come back (unchanged). If Tim answers Q-M2 "no", the item is limited to farms that were never closed (`everClosed` false) and a relaunched session gets the panel but no menu item, with a handle visible only while its instance is alive.

**R10. Nothing server side.** No new function version, no migration, no prompt change, no `schema-release` move, no new OI for activation. A Pages deploy only. Do not change `GUIDED_USERS` / `OPERATIONS` allowlists.

**R11. Strings.** New keys under `onboarding.guided.menu.*` in `en.json`: label "Guided setup", hint "{done} of {total}", open and hide aria labels, "Full screen", "Back to side panel", "Hide", "Don't show this again". No new colour tokens; both themes must pass the contrast guards (OI-0315 / OI-0316).

**R12. Out of scope.** Voice assistant (`renderAssistantControl`, `header.js:895`) is unchanged and coexists; no change to what the chat asks or saves; no bottom-nav change; no member-facing version.

## 4. Questions for Tim (plain language, recommended default first)

**Q-M1. When does the Guided setup button go away?**
- ★ **A. When you tell it you're done.** It stays until you press "Finish setup" or "Don't show this again", even after every item is answered or skipped. You never lose the chat while you're double-checking things.
- B. By itself, as soon as every item is answered or skipped. Fewer taps, but it can vanish while you're still looking things over.

**Q-M2. If a farm that already finished setup presses "Set up again" in Settings, does the button come back?**
- ★ **A. Yes**, at the top, until you finish or hide it again. (The dashboard card still does not come back.)
- B. No. The chat opens from Settings, but there is no button at the top.

**Tim's answers (card t2320s9232, 4:46 PM ET Dec 13, via Orchestrator), LOCKED, both A:**
- **Q-M1: A.** "When I tell it I'm done (Finish setup or Don't show this again). It stays even after everything's answered, so I can double-check." The item stays until the owner presses Finish setup or Don't show this again, even after every item is answered or skipped (R1).
- **Q-M2: A.** "Yes, at the top until I finish or hide it again." A finished farm that presses "Set up again" gets the item back at the top until the owner finishes or hides it again (R9). The dashboard card still does not come back.

Everything else in §3 is a Design ruling.

## 4a. Build's accepted defaults (2026-12-13)

Design accepted these Build defaults:

1. **Resume (R7):** no server cooldown; one resume per chat instance.
2. **Phone sheet bottom:** the sheet ends at 56px plus the safe-area inset, above the bottom nav.
3. **Route change:** on a phone, a route change minimizes the sheet; on desktop, navigation never hides the panel.
4. **Hide:** Hide calls `onLeave` once.

## 5. Files likely touched (Build)

| File | Change |
|---|---|
| `src/features/onboarding/client/setup-chat-host.js` (new) | Single instance, open / hide / mode, state store, visibility rule R1, teardown, unread dot |
| `src/features/onboarding/client/chat.js` | Build the chat into a host-provided container (panel or full screen), Hide replaces Leave for now, Q-P1 hook (R7), no `document.body` overlay of its own |
| `src/ui/header.js` | Sidebar item first in `dsk-nav` (line 64), phone first sub-row button (~136), `hidden` toggle from the store, bottom nav untouched |
| `src/main.js` | Hand-off opens the panel (388-396); teardown on user change (137-157) |
| `src/features/dashboard/index.js`, `client/setup-card.js`, `client/guided-settings.js` | Open through the host; share the setup read; refresh on host events |
| `src/styles/main.css` | Panel, dock push at ≥1100px, overlay at 900-1099px, phone sheet inset above the bottom nav, item style, unread dot |
| `src/i18n/locales/en.json` | R5 and R11 strings |
| tests | §6 |

## 6. Acceptance tests (numbered)

1. **Phone width (390px):** an owner with open setup sees "Guided setup" first in the top button row; tapping it opens a sheet down to the bottom nav; the bottom nav is tappable.
2. **Navigate mid-card (phone):** with an Approve card showing, tap Animals in the bottom nav; the sheet minimizes and Animals shows; tap "Guided setup" again; the **same** card is still there, unapproved, with no new assistant turn.
3. **Navigate mid-card (desktop 1280px):** the panel is docked and pushes the content; clicking sidebar items changes the page while the panel, its card and the typed draft stay.
4. **In-flight reply:** start a reply, hide the panel, wait; the reply completes; the dot shows; show the panel; the full reply is there.
5. **Reload:** with a transcript, reload; the item is shown; first open runs resume once (Q-P1) and shows the current section's card; hide and show again adds no second card.
6. **Live hide on completion:** press Finish setup (or Don't show this again after the confirm); the item and panel disappear on the current screen with no reload, and also on the dashboard card and Settings state.
7. **Non-owner:** a farm member never sees the item or the panel, including during an active owner session.
8. **Not shown:** completed, dismissed, pre-cutover, assistant off, and field mode.
9. **One instance:** open from the dashboard card, Settings and the hand-off in turn; only one chat exists.
10. **Relaunch:** a finished owner presses "Set up again"; the item appears (Q-M2 default), the dashboard card does not.
11. **Sign-out and switch accounts:** the panel closes and no transcript or card from the first account appears for the second.
12. **Full screen:** toggle to full screen and back; transcript and card survive; Escape returns to the panel.
13. **Widths:** 900-1099px overlays without pushing; ≥1100px pushes; sheets and map pickers from a card appear above the panel.
14. **Contrast and themes:** the item and panel pass the dark-mode and contrast guards in light and dark.
15. **Network calls:** route changes make **no** `setup` calls; the read count matches R6.

## 7. Order and dependencies

- Queue **after OI-0309 A** (Orchestrator). Client only; no function redeploy, no migration; activates with the normal Pages deploy.
- **0.4.1 driver:** independent. **Q-P1 (OI-0323) code:** independent, see R7. **OI-0313 uploads:** the wide mapping card should be checked in the narrow panel; the Full screen toggle is the answer if it is too cramped.

## 8. Size

Medium: about one Build session. New host module, a CSS block, header wiring and tests. No server work.

## 9. PR docs block

Docs: this brief `session_briefs/SETUP_CHAT_MENU_ITEM_OI-0325_2026-12-13.md`, OI-0325 in `OPEN_ITEMS.md`, the `onboarding/` and `src/ui/header.js` rows in `DOCS_MAP.md`. Calculations spec: unaffected (no calculation changes).
