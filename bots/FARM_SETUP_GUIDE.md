# Farm setup guide — connect a GTHO Farm Assistant

**Owner:** GTHO Design. **Spec:** [FARM_CONNECTOR_2026-11-23.md](../archive/session_briefs/FARM_CONNECTOR_2026-11-23.md) §4.6 (Sg=A′); [BOT_CONNECTOR_PR_B_2026-12-04.md](../archive/session_briefs/BOT_CONNECTOR_PR_B_2026-12-04.md) §5–§7 (GO-A′, Connected assistants, member-names switch; Tim card t1979s7875).
**Status:** written for #437 PR B. The connector opens to farms at go-live (#563, after PR C). Until then the steps below work only on a test project, and the assistant can read but not save.

This guide is for the **farm owner**. It takes about five minutes. You need a Grok Bot account and to be the **owner** of the farm in GTHO.

## What you get

A Grok Bot assistant that can look things up in your farm's GTHO data (and, once saving is switched on, record things after you say yes to each change). It has **its own GTHO login on your farm only**: it can't see other farms, can't manage members, can't change the farm record, and everything it saves is marked as the assistant's.

You never create a password for it and you never see or paste a key or token. GTHO creates the assistant's login for you when you approve the connection.

## 1. Add the template

1. Open the **GTHO Farm Assistant** template link the GTHO team sent you.
2. Add it to **your own** Grok Bot account. This creates a bot with the GTHO instructions. It gets its how-to guide from GTHO itself.
3. Optional: rename the bot to something you'll recognise.

The template contains no farm data and no credentials. Its source is `bots/templates/gtho-farm-assistant/` in the GTHO repository.

## 2. Add the GTHO connector by URL

1. In that bot's settings in Grok Bot, add a connector by **remote URL** (MCP).
2. Paste the **GTHO connector URL** the GTHO team gave you. It isn't listed in a public catalog during the test phase. The farm owner can copy that assistant link in GTHO from **Settings → Connected assistants** (**Copy assistant link**).
3. Start the connector's sign-in. Grok Bot sends you to GTHO.

## 3. Sign in and approve (the assistant's login is created)

1. GTHO's sign-in page opens. Sign in as **yourself**, the farm owner.
2. GTHO shows the **Connect an assistant** page: "An assistant is asking to connect to *your farm*." Check the farm name.
3. **Name for this assistant** (the connection's label): **Farm Assistant** by default. You can change it (for example "Farm Assistant – Sam's phone"). A farm can have **more than one** connected assistant; give each its own label.
4. Tap **Approve**. GTHO creates the assistant's own login, as a `bot` member of this farm only, and hands the connection back to Grok Bot. You return to Grok Bot, connected.
5. Tap **Deny** instead if you don't recognise the request. Nothing is created.

Only the farm **owner** can approve. Admins and team members see a message instead of the Approve button.

Check it worked: ask the bot "Which farm are you connected to?" It should name your farm.

## 4. Connected assistants

In GTHO, **Settings → Connected assistants** (owner and admins only) lists every assistant ever connected to the farm:

- its **label** and kind (Farm Assistant), the assistant app it's connected through, who connected it and when, and when it was last used;
- its state: **Connected**, **Disconnected (finishing sign-out)**, or **Disconnected**.

Team members don't see this section. The assistant itself never appears in **Manage members**, and its login can't open the GTHO app.

## 5. Share member names (off by default)

An on/off switch, **Share member names and ids with connected assistants**, is on the Connected assistants screen and on the **Farm Settings** card. It is the same switch in both places.

- **Off (default):** assistants can't see who is on your team.
- **On:** assistants can see each member's **name and role** (and an internal id) — never email or phone — so they can, for example, put a name to a task.
- Only the owner or an admin can change it. Assistants can never change it.
- If your operation has more than one farm, sharing counts as on only when it's on for every farm; the switch sets them all.

The switch appears once the GTHO update that adds it is live on your farm.

## 6. Disconnect

In **Settings → Connected assistants**, tap **Disconnect** on the connection and confirm. At once:

- the assistant's membership of your farm is removed,
- its login is blocked and signed out everywhere,
- its very next request to GTHO fails.

Anything it already saved stays, marked as the assistant's. If the sign-out can't finish straight away, the row shows "Disconnected (finishing sign-out)" and GTHO finishes it the next time the list loads. To connect again later, repeat steps 2–3; you get a new login.

## Safety notes

- Never paste a password, code or sign-in link into the bot's chat. GTHO never asks for one there.
- The assistant shows you a preview of every change and saves only after your yes (once saving is on). If it ever says it saved something without showing you first, tell the GTHO team.
- Questions or problems: use **Feedback** in the GTHO app.
