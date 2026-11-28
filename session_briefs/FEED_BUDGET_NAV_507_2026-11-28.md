# #507 — Feed Budget as its own desktop menu item

**Status:** **LOCKED** by Tim, 2026-11-28 12:12 PM ET, on Orchestrator card **t1767s6975**: **MN1**. The request is t1765u. Design · base `origin/main` `9650bac`. No migration, no calc change. Refs #377.

## Scope
- **Desktop:** a new top-level sidebar and top-nav item **"Feed Budget"** right after **Feed** (`src/ui/header.js`, `sidebarNavItem` and `navLink`, test ids `nav-feed-budget`). It goes to a new route **`#/feed-budget`** and is added to the header route→screen map.
- **The Feed Budget page** holds the whole stored-feed plan card as it is today, in the same order: forecast, Season to date, This month, price note, Scorecard (with the run-rate panel), and the "Stored feed by month" report. It's moved, not forked; one renderer.
- **Feed screen on desktop:** the plan card is replaced by a one-line summary (forecast status, or "No plan yet") with an **"Open Feed Budget"** link. The Feed Day Goal banner keeps its no-plan run-rate behaviour (2b ruling 1).
- **Phone (MN1):** no bottom-nav change. On the phone, Feed keeps the plan card in place with an "Open Feed Budget" link, and `#/feed-budget` also works there if opened.
- The Reports "Stored feed" tab and "Open in Reports" stay as built.

## Acceptance sketch
- Desktop: the Feed Budget item shows after Feed, is highlighted on `#/feed-budget`, and the page renders the full card. The Feed screen shows the summary plus the link.
- Phone: the bottom nav is unchanged, and Feed still shows the card with the link.
- Existing plan card, scorecard and report tests pass after the move; one nav test is added.
