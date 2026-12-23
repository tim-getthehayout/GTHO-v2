# #630 First-time invited-user landing page (Option B). Build brief, rev 1, 2026-12-23

**Status:** **READY FOR BUILD** (0 open questions).
**Decisions (Tim, verified in Orchestrator transcript, Dec 23 2026):**
- `t2595s10209` (7:40 AM ET): Keep shareable copyable invite links (`#invite={uuid}`). **No emailed invites.**
- `t2596u` (7:22 AM ET): *"Ok my son Pete is trying to login. When we send a link it doesn't land on a page where the person enters their email and sets their password. It just goes to regular login. They should get a first time user page that is more clear"*
- `t2597s10218` (7:41 AM ET): **`Option B: Build the signup page plus prefill invited email, show the farm name, and fix lowercase email matching (includes held migration 074+).`**

**Base commit inspected:** `/workspace/forgejo-gtho-v2` at `main` `43fcb58ce109a6fbfa114bcf7fb2f79eeb5e4a94` (read-only).
**Schema today:** `RELEASED_SCHEMA_VERSION = 72`, `HELD_SCHEMA_VERSIONS = []`. `073` is reserved by `OI-0355` F1–F3 (`073_connector_batch_atomics.sql`). This brief reserves **`074`** (`074_invite_landing_rpc.sql`).

---

## 1. Two-PR Release Sequence (Standard Held-Migration Pattern)

- **PR 1 (Code + held migration `074` — build now):**
  - Adds `supabase/migrations/074_invite_landing_rpc.sql` (**held** — NOT applied in PR 1).
  - Adds `INVITE_LANDING_SCHEMA_VERSION = 74` and appends `74` to `HELD_SCHEMA_VERSIONS` in `src/data/schema-release.js` (`RELEASED_SCHEMA_VERSION` stays `72`!).
  - Client ships full Option B UX immediately with graceful fallback when `schema < 74` (see §3): even before `074` applies, invited visitors **immediately** stop seeing the regular Log In screen and land straight on the clear first-time **"Create your account"** signup view.
  - Note: If `073` has not yet merged/released when PR 1 goes to merge, `074` stays safely held beside `073`. Do NOT bump `RELEASED_SCHEMA_VERSION` in PR 1.
- **After PR 1 merges (Tim go-live gate via Orchestrator):**
  1. Verified prod backup (100% row-count parity check).
  2. Apply `074_invite_landing_rpc.sql` to prod (`sxkmultsfsmfcijvsauf`) — record ledger timestamp.
  3. **PR 2 (Release):** remove `74` from `HELD_SCHEMA_VERSIONS`, bump `RELEASED_SCHEMA_VERSION` (only once `<= 73` is released too; never skip an unapplied lower migration!).
  4. **Redeploy edge functions checking `RELEASED_SCHEMA_VERSION`:** **`gtho-mcp`** AND **`gtho-onboarding`** (standing schema-release rule, Dec 21 2026).

---

## 2. Migration `supabase/migrations/074_invite_landing_rpc.sql`

Two tightly scoped changes, nothing else:

1. **New read-only RPC `public.get_invite_preview(p_token uuid)`:**
   - Returns `TABLE(operation_name text, invited_email text, invited_name text, role text)`.
   - `LANGUAGE sql` or `plpgsql`, `STABLE`, `SECURITY DEFINER`, `SET search_path TO ''`.
   - Bot guard first: `IF public.is_bot() THEN RAISE EXCEPTION 'get_invite_preview: not available to a connected assistant' USING ERRCODE = '42501'; END IF;`
   - If `p_token IS NULL`, return 0 rows.
   - Query strictly filtered to unclaimed invites:
     ```sql
     SELECT o.name, om.email, om.display_name, om.role
     FROM public.operation_members om
     JOIN public.operations o ON o.id = om.operation_id
     WHERE om.invite_token = p_token
       AND om.user_id IS NULL
       AND om.accepted_at IS NULL
     LIMIT 1;
     ```
   - Explicit grants (no `PUBLIC` execute):
     ```sql
     REVOKE ALL ON FUNCTION public.get_invite_preview(uuid) FROM PUBLIC;
     GRANT EXECUTE ON FUNCTION public.get_invite_preview(uuid) TO anon, authenticated;
     ```
   - Why safe: requires an unguessable UUIDv4 `invite_token`; returns 0 rows once claimed (`user_id` set or `invite_token` nulled) or cancelled (row deleted); exposes zero list/enumeration capability and zero farm data beyond the invited farm's name and the invitee's own pending row.

2. **Fix `public.claim_pending_invite(p_email text, p_user_id uuid)` case sensitivity:**
   - Carry forward the exact body from `supabase/migrations/060_bot_connector.sql:1081-1103` (keeping `public.is_bot()` guard, `auth.uid()` check, `lower(auth.jwt() ->> 'email') IS DISTINCT FROM lower(p_email)` check, `SECURITY DEFINER`, and `search_path TO 'public', 'pg_temp'`).
   - Change line 1100 `WHERE email = p_email` → `WHERE lower(email) = lower(p_email)`.
   - Keep existing ACL/grants intact (`CREATE OR REPLACE FUNCTION` preserves them).

*(No changes to `claim_invite_by_token`, tables, indexes, RLS policies, or `operation_members` schema. Do NOT add an anon SELECT policy on `operation_members` or `operations`.)*

---

## 3. Client UX & Routing (`src/features/auth/`, `src/main.js`, `src/i18n/locales/en.json`)

1. **Default mode when invited (`src/features/auth/index.js:64`):**
   - Today: `let mode = 'login'` even when `opts.inviteToken` is present.
   - Change: when `opts.inviteToken` is a valid invite UUID, initialize `mode = 'signup'`.
   - When NO invite token is present, keep `mode = 'login'` unchanged.

2. **Dedicated first-time invited-user presentation:**
   - When in invited mode (`Boolean(opts.inviteToken)` and invite not known-invalid):
     - Clear banner/heading showing farm name once loaded: e.g. **"You've been invited to join {farmName}"** (fallback while loading or when `schema < 74` / RPC unavailable: existing **"You've been invited to join an operation"**).
     - Card subtitle in signup mode: **"Create your account"** (clearer than generic "Sign Up" for first-time invited users).
     - Short helper line under heading: e.g. **"Create your account to join {farmName}."** (or generic equivalent without farm name) + note that if email confirmation is required, the confirmation link brings them straight back to the farm.
     - Keep all required signup hardening fields (`Full name`, `Country`, US `State`, `Email`, `Password`, `Confirm Password`, Turnstile captcha if configured, privacy note).
     - Keep the bottom toggle **`"Already have an account? Log in"`** so existing GTHO users who were invited can switch to Log In and still claim the invite. Keep the invite banner visible if they switch to Log In.

3. **Prefill from `get_invite_preview` (gated by `hasSchemaFeature(INVITE_LANDING_SCHEMA_VERSION)` / `>= 74`):**
   - Add `fetchInvitePreview(token)` helper in `src/features/auth/invite-claim.js`:
     - Calls `supabase.rpc('get_invite_preview', { p_token: token })`.
     - Distinguishes 3 states:
       - `{ status: 'ok', operationName, invitedEmail, invitedName, role }` (1 row)
       - `{ status: 'invalid' }` (RPC succeeded, 0 rows — used, expired, cancelled, or unknown UUID)
       - `{ status: 'unavailable' }` (client `< 74`, Supabase not configured, or network/RPC error)
   - **`status: 'ok'`:**
     - Show `operationName` in the invite banner/subtitle.
     - Prefill `emailInput` with `invitedEmail` **only if the user hasn't typed into it yet** (keep it editable — do NOT disable/lock it, so typos or existing-account logins still work).
     - Prefill `signupForm.fullName` with `invitedName` **only if empty** (editable).
     - Preserve preview state across `signup` ↔ `login` mode toggles in the same overlay.
   - **`status: 'invalid'`:**
     - Clear `gtho_invite_token` from `sessionStorage` so a dead link doesn't trap the user.
     - Show a clear invalid-invite screen/banner (`members.inviteInvalid` / `members.inviteInvalidDesc`) with buttons/links to normal **Log In** or **Create a new account** (non-invited).
   - **`status: 'unavailable'`:**
     - **Degrade gracefully** — do NOT show invalid-invite error! Keep the invited signup view with generic copy and empty editable fields so users can still sign up and claim (and `emailRedirectTo` still carries `?invite=<token>`).

4. **Welcome message helper (`getOperationNameForToken`):**
   - Reuse `fetchInvitePreview(token)` when `schema >= 74` (wait — note on arrival AFTER claiming, `user_id` is now set so `get_invite_preview` returns 0 rows; that's expected! Capture `operationName` while signed out OR let the existing RLS query run once signed in since the user is now a member of that operation!). Document clearly in code comment so nobody breaks the post-claim toast.

5. **Out of scope (do NOT change):**
   - Shareable link format (`#invite={uuid}`) and confirmation return (`?invite={uuid}`).
   - Member management invite creation UI / copyable link / no-email hint (locked by Tim `t2595s10209`).
   - Do NOT add any email-sending code, edge functions, or SMTP.

---

## 4. Tests & Verification Evidence

- **Migration / SQL unit tests (or pgTAP / schema check tests following repo convention):**
  - `get_invite_preview` returns `(operation_name, invited_email, invited_name, role)` for an unclaimed invite token (as `anon` and `authenticated`).
  - `get_invite_preview` returns 0 rows for an unknown UUID, a claimed row (`user_id IS NOT NULL`), or a cancelled row.
  - `get_invite_preview` rejects a bot (`is_bot() = true`) with `42501`.
  - `claim_pending_invite` matches mixed-case invite email vs lowercase/uppercase auth email (e.g. `Pete@Example.com` vs `pete@example.com`).
  - Schema-release tests pass with `RELEASED_SCHEMA_VERSION = 72`, `HELD_SCHEMA_VERSIONS = [73, 74]` (or `[74]` if `073` already moved).
- **Client unit tests:**
  - `renderAuthOverlay` with `inviteToken` starts in `signup` mode (NOT `login`), shows invited heading, and keeps `"Already have an account? Log in"` toggle.
  - Without `inviteToken`, starts in `login` mode unchanged.
  - `status: 'ok'` shows farm name and prefills email + full name (editable; does not overwrite user edits across mode toggles).
  - `status: 'invalid'` clears `gtho_invite_token` and shows invalid-invite state with Log In / Create account options.
  - `status: 'unavailable'` (including `schema < 74` and RPC error) keeps invited signup view with generic copy (does NOT falsely show invalid).
  - `emailRedirectTo` still includes `?invite=<token>` on signup.
- **Playwright screenshots (desktop + iPhone 390):**
  - Invited landing page with farm name + prefilled email (`status: 'ok'`).
  - Invited landing fallback (`status: 'unavailable'`).
  - Invalid-invite screen (`status: 'invalid'`).
- **Docs bundled in PR 1:**
  - Update `PROJECT_STATUS.md`, `PROJECT_CHANGELOG.md`, `OPEN_ITEMS.md` (note `#630` link-sharing locked per `t2595s10209`, Option B first-time signup landing implemented, held `074` awaiting prod apply + release + dual edge redeploy).
  - Include `## Docs` block referencing this brief.
