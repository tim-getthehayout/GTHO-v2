# User Approve is the only gate for connecting an assistant

**Date:** 2026-12-06 (America/New_York / ET) | **Owner:** GTHO Design | **For:** GTHO Build
**Parent:** #437 / #563 (farm connector). Tim t2041u, 8:01 AM ET Dec 6, exact words: "the MCP approval process by the user should be all that is needed".
**Status:** **Ready for GTHO Build**, except the one Tim card in §10 (accept any registered client vs only Cursor / Grok Bot redirect hosts). Design's recommendation is in that section; Build can start the code against the recommended default and must not ship the other option unless Tim picks it.
**Does not write:** Design does not write `src/`, `tests/` or `supabase/`. Build writes those from this brief.
**Base at writing:** `origin/main` `f7fc2250`. Prod stamp 64; `RELEASED_SCHEMA_VERSION = 64`; `HELD_SCHEMA_VERSIONS = []`; `CATALOG_SCHEMA_VERSION = 63`.
**No SQL, no migration, no RLS, no CHECK change.**

**Addendum (2026-12-06 8:09 AM ET):** After Tim's #563 test bot connected, the GTHO connector showed up as an account-level connector on other Grok Bots (needsAuth, then 17 tools). One owner Approve can let every assistant on that Grok Bot account use the same connection name and permission. This is a Tim-facing note, not a blocker and not a new Tim card. See §3 (consent copy and naming), §5, and §10.

## 0. One paragraph

Today a farm owner cannot finish "Connect an assistant" until Design (or an operator) first pastes that OAuth client id into the secret `GTHO_CONNECTOR_CLIENTS`. That was a reasonable test-time lock, and it is why this morning's #563 connect had to pause on the Approve page. It cannot scale: Supabase Auth's OAuth 2.1 server has dynamic client registration on, and this morning a single Grok Bot connect registered **two** clients, both named "Cursor", public, redirects `https://www.cursor.com/agents/mcp/oauth/callback` and `http://localhost:8787/callback`, nine seconds apart. Clients appear to register per connect, so a hand-maintained allowlist will always be behind. Tim's direction is that the owner's own Approve on the GTHO consent page is the gate. This item removes `GTHO_CONNECTOR_CLIENTS` as a requirement and as a gate, keeps `GTHO_CONNECTOR_ENABLED` as the kill switch, shows the owner the client's declared name and redirect host with a clear warning that those are self-declared, leaves per-connection Disconnect in Settings as it is, and keeps Can save on its existing later card.

## 1. What I checked (read-only, 2026-12-06 8:04 AM ET)

- `src/features/connector/server/config.js`: `readAdminConfig` (used by `gtho-connector-provision` and `gtho-connector-connections` via `supabase/functions/_shared/connector.js`) fails 503 with `missing:GTHO_CONNECTOR_CLIENTS` or `invalid:GTHO_CONNECTOR_CLIENTS` if the secret is absent, empty, not a JSON object, or has a kind outside `CLIENT_KINDS` (`grok_bot`, `gtho_hosted`, `other`). `readMcpConfig` (`gtho-mcp`) does **not** read this secret. `GTHO_CONNECTOR_ENABLED` must be the string `true` or every function stays 503 (`disabled`).
- `src/features/connector/server/provision.js` lines 108–115: after the bot session claims the authorization (GO-A′), `client = config.clients.get(oauthClientId)`. If the id is missing from the map, the function denies the authorization as the bot, throws `403 client-not-allowed`, and the failure path bans the new login and leaves no connected row. That is the only allowlist gate. The same `client` value is written onto `connector_connections`, `connector_audit_events`, and later copied onto `connector_calls` / weekly summaries from the connection row (060 RPCs stamp `client` from the database, never from arguments).
- What `client` (the kind) is used for, and what it is **not**:
  - **Used for:** activity-list and Connected assistants labels (`connector.client.grok_bot` → "Grok Bot", `gtho_hosted` → "GTHO hosted", `other` → "Other client"); weekly summaries grouped by `client`; reviewer rows; audit and call history.
  - **Not used for:** the bot user type (that is `operation_members.role = 'bot'` and `app_metadata.gtho_bot`); the connection kind (`farm_assistant`, with onboarding later in PR D); Look only vs Can save (`access_level`); which farm the bot can see (RLS / pin); or tool reach.
- The 060 CHECKs require `client IN ('grok_bot','gtho_hosted','other')` on `connector_connections`, `connector_calls`, `connector_audit_events`, and `connector_weekly_summaries`. Changing the enum would be SQL. This item keeps the three values and derives them in code.
- `approve-page.js` never reads the authorization (GO-A′: the owner's session must not call OAuth get/approve). Today's page shows the farm, three bullets, label, member picker, Look only / Can save radios (default Look only), Approve / Deny. It does **not** show the OAuth client name or redirect host. Deny calls nothing; the authorization expires. `client-not-allowed` maps to `connector.errClient` ("This assistant is not one GTHO accepts.").
- Auth behavior, confirmed from current GoTrue: `GET /auth/v1/oauth/authorizations/{id}` as a signed-in user **binds** `user_id` if it is empty (this is the claim). There is no admin GET for an authorization. Admin can list or get an OAuth **client** (`/auth/v1/admin/oauth/clients/{client_id}`) and that returns `client_name` and `redirect_uris`, but only if we already have the client id. The consent URL, as forwarded today, carries `authorization_id` only. So the consent page cannot show a live name and host on first paint without either a client id from somewhere that does not claim, or a bot claim first.
- Per-connection revoke already exists: Settings → Connected assistants (owner/admin) has one-click Disconnect (`gtho-connector-connections`, 060 §8.3, `ban_duration`, audited `disconnect` / `auth_revoked`). The approve page already tells the owner this (`connector.approvePoint3`). This item does not rebuild that list.
- `connector_retention_sweep` (060, service role, nightly cron is a #563 go-live step) flags partial sequences, rolls up weekly summaries, purges 90-day calls and tokens, and expires onboarding sessions. It has no Auth access and cannot delete or list OAuth clients. Do not extend it in this item.
- Can save is already on the consent page as a radio and in Settings as `set_access`. Turning Can save on for a live connection remains a **separate #563 go-live card**. This item does not change that, and does not default a new connection to Can save (missing/empty still fails safe to `look_only`).

## 2. What replaces CLIENTS

### 2.1 The gate

The owner's Approve on `#/oauth/consent` is the gate, after the owner has signed in as themselves. Provision still:

- refuses anyone who is not the accepted owner of that farm;
- claims the authorization as the new bot login only (GO-A′ is unchanged);
- requires a label and an accepted human member;
- defaults access to Look only;
- keeps `GTHO_CONNECTOR_ENABLED=true` as the kill switch (anything else stays 503).

It no longer requires the OAuth client id to appear in a secret.

`readAdminConfig` stops requiring `GTHO_CONNECTOR_CLIENTS`. If the secret is still set in prod (it is, from #563), ignore it: do not use it as a gate and do not use it as the kind source. After this lands and is deployed, the secret may be left in place or deleted in a later ops step; deleting it is not part of this item and is not a Tim card.

`GTHO_CONNECTOR_GATE_KEY`, `GTHO_CONNECTOR_ORIGINS`, platform keys, and `GTHO_CONNECTOR_RESOURCE_URL` are unchanged.

### 2.2 Optional emergency denylist (defence in depth, Design decision)

Add an **optional** secret `GTHO_CONNECTOR_CLIENT_DENY`. Missing, empty, or `[]` means deny nobody. Valid value: a JSON array of strings, each an OAuth client id and/or a redirect host (e.g. `"evil.example"`). If the claimed client id or its redirect host matches (case-insensitive host compare, exact id compare), provision/inspect denies as the bot, returns `403 client-not-allowed`, and follows the existing failure cleanup (ban the login, no connected row, audit `approve_failed`). An invalid value (not JSON, not an array of strings) is `invalid:GTHO_CONNECTOR_CLIENT_DENY` and the owner functions stay 503 — fail closed, same pattern as today's invalid CLIENTS. This is an emergency brake, not a standing allowlist, and it is not required to start the functions.

### 2.3 Host allowlist (only if Tim picks option B in §10)

If Tim picks "only Cursor / Grok Bot redirect hosts", provision also refuses a client whose redirect host is not on this list (same `client-not-allowed` path):

- `cursor.com` and `www.cursor.com`
- `localhost` and `127.0.0.1` (the second redirect observed this morning, `http://localhost:8787/callback`)

No other hosts. A later client (ChatGPT, Claude, a hosted GTHO assistant, a new Cursor host) would need a docs-and-code follow-up. This is **not** the recommended default. If Tim picks option A (recommended), do not ship this host gate; still derive kind from hosts as in §2.4.

### 2.4 How to stamp `client` (the kind) without the map

The column stays required and the CHECK stays. Derive it at claim time from the **redirect URI host**, not from `client_name` (names are self-declared):

| Redirect host (first `redirect_uri` on the authorization, else the client's registered uris) | `client` kind |
|---|---|
| `cursor.com`, `www.cursor.com`, `localhost`, `127.0.0.1` | `grok_bot` |
| A host that is already in `GTHO_CONNECTOR_ORIGINS` (the GTHO app origins, e.g. `getthehayout.com`) | `gtho_hosted` |
| Anything else, or a missing / unparseable redirect | `other` |

Show the human label with the existing i18n keys. Do not add a fourth kind (that would be SQL).

Store `oauth_client_id` as today. Put the declared `client_name` and the redirect **host only** (no query string, no path secrets) in the `provision` / `approve` audit `detail` JSON. Do not add columns.

## 3. Consent page: what the owner must see

The owner must see the client's declared name and redirect host, plus a clear warning that those are self-declared, **before** Auth-approve runs. Because GET on the authorization binds the caller, the owner's session still must not call OAuth get/approve (GO-A′ stays locked).

### 3.1 Preferred path, if a client id is available without claiming

Build first checks, on the existing non-prod or prod Auth project (no new spike), whether the consent URL or any other **non-claiming** source already carries `client_id`. If it does, a new owner-only inspect that uses the service role on `GET /auth/v1/admin/oauth/clients/{client_id}` can return `client_name` and redirect host on page load, with no bot login created yet. The rest of the page (label, member, Look only default) stays as today, and Approve then runs today's provision (minus the CLIENTS check, plus denylist / kind derivation). Deny still calls nothing.

### 3.2 Expected path: two-step on the same page (no SQL)

If there is no client id without claiming — the expected case — split the current one-shot provision:

1. **First screen** (page load, no Auth call): farm name, existing bullets, label, member picker, Look only default (Can save radio stays as already built; do not hide it and do not change the Can-save go-live rule). Add a short line that the next step will show the assistant's declared name and address. Under the label field, hint that the name is for the **account**, not for one chat bot — on Grok Bot, every assistant on the account can use this connection. Keep the default label `Farm Assistant` (already an account-level name; do not default to a per-bot name such as "Clean test bot"). Also show this account-wide note, verbatim or equivalent: **"On some assistant hosts, including Grok Bot, this connection may be used by every assistant on that account, not only the one you are connecting now."** Primary button: **Continue**. **Deny** still calls nothing; the authorization expires.
2. **Continue** calls a new owner-only `inspect` (same function, a second action, or a stage on provision — Build's call). It does today's owner checks, creates the bot login, mints, claims as the bot, reads `client` / `client_name` / `redirect_uri` from the authorization details (the test fixture already returns `client.client_id` and `client.client_name`; also read `redirect_uri` from the details when present, else the admin client record after the id is known), derives kind, checks the denylist (and the host gate only if Tim picked B), signs the mint out, and returns `{ inspect_id, client_name, redirect_host, client }` only. It does **not** Auth-approve, does **not** insert `connector_connections` or the bot member row, and never returns a token, a password, or `authorization_id`.
3. Stash the pending authorization id and expiry only in the bot user's `app_metadata` (already used for `gtho_bot`, `connection_id`, `operation_id`). Do not put `authorization_id` in a GTHO table, in the browser, in logs, or in audit rows. Pending expiry: 10 minutes from claim, matching Auth's authorization TTL.
4. **Second screen** shows: declared client name, redirect host, and this warning, verbatim or equivalent: **"This name and address are declared by the assistant, not verified by GTHO. Anyone can register a client with a familiar name."** Repeat the account-wide note from the first screen. Also show the farm, the chosen label, and the already chosen access level. Remind the owner they can disconnect later in Settings → Connected assistants, and that Disconnect ends access for every assistant using this connection. Buttons: **Approve** / **Deny**.
5. **Approve** remints as that bot, Auth-approves, inserts the connection and member rows, writes `provision` then `approve` audits as today (include name and host in `detail`), clears pending metadata, signs out, returns `redirect_url`.
6. **Deny** after inspect remints, Auth-denies, bans the login, writes `approve_failed`, leaves no connected row. Reuse existing audit actions only (`provision`, `approve`, `approve_failed`, `refused`, …). A new action string would need a CHECK change (SQL) — do not add one.
7. **Abandoned inspect:** if the owner closes the tab after Continue, an unbanned bot login can remain with no connection row. On Approve/Deny after expiry, refuse and ban. Also, when the Connected assistants list loads (it already retries unfinished Auth revokes), ban any `gtho_bot` login for that farm whose pending metadata is past expiry and that has no active connection row, and audit `approve_failed`. If Auth admin cannot be queried that way without a heavy list, still ban on the expired confirm/deny path and leave a short follow-up note in the PR; do not add SQL to `connector_retention_sweep` for this.

Do not create the bot login on first paint, and do not weaken GO-A′.

Copy: new i18n keys for the warning, the account-wide note, the label hint (name the connection for the account, not one bot), the name/host lines, Continue, and the second-screen heading. Keep `connector.errClient` for denylist / host-gate refusals.

## 4. Settings revoke

No new work beyond §3.2 item 7. Disconnect, `set_access`, and the list stay as built. After this item, a connection that got through Approve can still be ended at once by the owner or an admin.

## 5. Abuse and risk

- **Phishing / look-alike names.** Anyone can register an OAuth client named "Grok Bot" or "GTHO". Mitigation is the warning on the second screen, showing the redirect host, the owner's own sign-in plus explicit Approve, Look only as the default, and Disconnect. Kind is derived from the host, not the name, so a fake "Grok Bot" at `evil.example` is labelled "Other client" (or refused, if Tim picked option B or the host is on the denylist).
- **A client still cannot skip the owner.** DCR creates a client; it does not create a farm connection. Provision still requires the accepted owner, a live authorization, and Approve.
- **Look only default; Can save stays a later card.** This item does not enable writes. A Look-only connection still cannot issue or consume a write token.
- **The gate key and RLS are unchanged.** `gtho-mcp` still needs the bot JWT and `GTHO_CONNECTOR_GATE_KEY`. Farm data still runs as the bot, never as the service role.
- **Registration spam / orphan Auth clients.** Dynamic registration can create many unused OAuth clients (this morning: two for one connect). Those live in Auth, not in GTHO tables. This item does not delete them, and `connector_retention_sweep` must not be taught to. If spam becomes a problem, a later ops note can cover an Auth-admin cleanup of clients that have no `connector_connections.oauth_client_id` and are older than some age; that is out of scope here and would not be a migration.
- **A Grok Bot connection is account-wide (addendum 8:09 AM ET, after the #563 test).** In Grok Bot a connector is attached to the account, not to one chat. After Tim approved Look only on the test bot, the GTHO connector appeared on other bots on the same account (needsAuth, then 17 tools). One owner Approve can therefore give every assistant on that account access under **one** connection's name and permission level. Assistant activity for all of those bots shows under that one connection name. A later Can save on that connection would let every bot on the account save, not only the one that was connected. GTHO cannot change Grok Bot's account-wide model in this item. Mitigations, all in this brief: the consent page says the connection may be used by every assistant on that account (§3); Look only stays the default; Disconnect in Settings ends the connection for all of them at once; the label is named for the account, not for one bot. This is a Tim-facing note, not a blocker and not a new Tim card. The later Can save go-live card, and #563 post-test cleanup, must include it.
- **Other account-level connectors on a Grok Bot** (Supabase and others appearing on a brand-new bot, even before GTHO is added) stay a separate #563 test issue. This item does not change that.

## 6. Files Build changes (guidance, not a patch)

| Area | Change |
|---|---|
| `src/features/connector/server/config.js` | Stop requiring `GTHO_CONNECTOR_CLIENTS`. Parse optional `GTHO_CONNECTOR_CLIENT_DENY`. Kind helper from redirect host. Keep `CLIENT_KINDS`. |
| `src/features/connector/server/provision.js` (and owner-function wiring) | Drop the `config.clients.get` gate. Inspect + confirm as in §3 (or single provision if §3.1 applies). Denylist / optional host gate. Derive `client`. Audit `detail` includes name and host. |
| `src/features/connector/approve-page.js` and `en.json` | Two-step UI; the warning / name / host; the account-wide note and label hint (§3, §5). |
| `src/features/connector/server/connections.js` | Abandoned-inspect cleanup on list load, if reasonably possible (§3.2 item 7). |
| `tests/unit/connector/owner-functions.test.js`, `approve-page` tests | See §8. |
| `PROJECT_CHANGELOG.md` | One row, ET, no secrets, no prod ids. |
| `V2_INFRASTRUCTURE.md` §8.5 | Design updates this in the docs tip; the code PR points at it. |

Nothing under `supabase/migrations/`. No `RELEASED` / `HELD` change.

## 7. SQL

**None.** If Build finds a CHECK, column, or RPC that cannot support inspect/confirm or the denylist without a migration, stop and tell Design; that would need a Tim card plus a verified backup. Do not widen `CLIENT_KINDS` or audit `action` in this item.

## 8. Acceptance tests

| # | Gate | Pass means |
|---|---|---|
| S1 Scope | §6, §7. | No `supabase/` migration, no RLS, no CHECK change, no Can-save go-live, GO-A′ intact (owner JWT never calls OAuth get/approve; no token or `authorization_id` in replies, logs, or audits). |
| S2 Config | §2.1–2.2. | Owner functions start with `GTHO_CONNECTOR_ENABLED=true` and no `GTHO_CONNECTOR_CLIENTS`. They still 503 when disabled. Invalid denylist → 503 `invalid:GTHO_CONNECTOR_CLIENT_DENY`. Empty/missing denylist allows a normal approve. |
| S3 Unknown client | §2. | A client id that is not in any leftover CLIENTS map can be approved; kind is `other` unless the host rule says otherwise. The old test "unlisted OAuth client is denied" is replaced by this and by the denylist test. |
| S4 Kind | §2.4. | Cursor / `localhost` host → `grok_bot`; a `GTHO_CONNECTOR_ORIGINS` host → `gtho_hosted`; anything else → `other`. A client_name of "Grok Bot" with a non-Cursor host is still `other`. |
| S5 Denylist | §2.2. | Matching client id or host → `403 client-not-allowed`, Auth deny, login banned, no connection row, `approve_failed`. |
| S6 Host gate | §2.3, only if Tim picked B. | A non-listed host is refused the same way. If Tim picked A, this test asserts the opposite: a non-Cursor host can be approved as `other`. |
| S7 Consent UI | §3. | Before Auth-approve, the page shows declared name, redirect host, the self-declared warning, and the account-wide note (the connection may be used by every assistant on that account). The label field hints to name it for the account, not one bot. Deny on the first screen still calls nothing. Deny after inspect cleans up as §3.2 item 6. Approve still redirects. Only the owner can continue. |
| S8 Settings | §4. | Disconnect still ends an approved connection. |
| S9 Tests / build | — | Existing owner-function, approve-page, and connections tests stay green after the expected edits; both Node versions; lint and both builds. |

## 9. Deploy

Merging changes no prod behavior until the owner functions are redeployed. This is a go-live step and needs a **Tim card** after Design's PASS and merge.

- Required: `gtho-connector-provision`.
- Also redeploy `gtho-connector-connections` if it shares the updated config loader (it does today).
- `gtho-mcp` does not read CLIENTS and does not need this change for behavior; include it in the same card only if Build is already redeploying it (for example the catalog 63 redeploy still waiting on the #563 test).
- Use the same deploy path as #563 (`npx -y supabase@2.122.1`). Change no data, no other secrets, and do not turn Can save on. After deploy, a leftover `GTHO_CONNECTOR_CLIENTS` secret is ignored; no need to delete it on this card.
- Do not deploy until the in-flight #563 Look-only test has either finished or Tim has said this deploy may go ahead of it.

## 10. Open for Tim

**One card** (unchanged below). Everything else in this brief is a Design decision (denylist optional, kind from host not name, two-step consent if Auth cannot show the name without claiming, no SQL, no sweep change, Can save unchanged, account-wide consent copy and naming).

**Note for Tim, not a question and not a blocker:** After this morning's test, a Grok Bot connector is account-wide. Approving one assistant can let every bot on that Grok Bot account use the same farm connection, and their activity will show under that one name. If you later turn on Can save for that connection, every bot on the account could save. The Approve page will say this, the default stays Look only, and Disconnect in Settings still turns it off for all of them. Name the connection for the account (for example "Farm Assistant"), not for one chat. No new choice is needed from you for this item; the later Can save card will include this.

**Question:** After this change, which assistants may an owner approve?

- **A (recommended).** Any assistant that has a registered OAuth client, once the owner signs in and taps Approve. GTHO still refuses only an emergency denylist entry, and still shows the declared name, the redirect host, and the warning that names are not verified. This matches Tim's words: the user's own Approve is all that is needed. A later ChatGPT, Claude, or hosted GTHO assistant would work without a code change.
- **B.** Only assistants whose redirect address is on Cursor / Grok Bot's known list (`cursor.com`, `www.cursor.com`, `localhost`, `127.0.0.1`). Anything else is refused, even after Approve. Safer against a look-alike client at an unexpected address, but Design (or a follow-up) has to add every new host by hand — the same scaling problem as today's allowlist, just smaller.

**Recommendation: A.** The warning, the redirect host on the page, Look only, and Disconnect are the protections. B is a standing allowlist under another name.

## 11. Docs block (for the code PR body)

Docs link:
- `session_briefs/CONNECTOR_USER_APPROVE_ONLY_2026-12-06.md` (followed)
- `V2_INFRASTRUCTURE.md` §8.5 (CLIENTS is no longer a required gate; this docs tip)
- `session_briefs/BOT_CONNECTOR_PR_B_2026-12-04.md` §5.1 (GO-A′ unchanged)
- `session_briefs/BOT_CONNECTOR_060_2026-12-03.md` (the phrase "pre-registered OAuth client" on `oauth_client_id` is superseded: the column still stores the id, but the id is no longer looked up in `GTHO_CONNECTOR_CLIENTS`)

Use **Refs #563 and #437** only (no close keyword). Code PRs merge on Design PASS under the standing gate; no Tim merge card. The redeploy is a later Tim card (§9).

## 12. Out of scope

- Can save go-live, gate-key rotation, and the rest of the #563 checklist.
- Turning off dynamic client registration on the Auth server.
- Cleaning unused Auth OAuth clients.
- Changing Grok Bot's account-wide connector model (GTHO can only warn, default to Look only, and revoke the one connection). Other account-level connectors on a new Grok Bot (for example Supabase) stay with #563.
- PR D onboarding.
- Changing activity labels beyond using the derived kind with the existing i18n keys.
