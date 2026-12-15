# gtho-signup-alert — operator notes

Build-owned notes for the `gtho-signup-alert` Edge Function. Brief: `design-scratch/SIGNUP_ALERT_2026-12-14.md` (lands as `session_briefs/SIGNUP_ALERT_2026-12-14.md`). It builds on signup hardening (migration 069, `user_profiles`).

## What it does

When a new person finishes the first-run profile questions, the 070 trigger on `public.user_profiles` inserts one `public.signup_alerts` row and queues one `pg_net` POST of `{alert_id, user_id}` to this function. The function then:

- emails **tim@getthehayout.com only** (plain text, from Get The Hay Out <no-reply@getthehayout.com>) through the Brevo transactional API;
- POSTs the signup to Orchestrator's routine, signed with `X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the exact body bytes>`;
- records each outcome on the row. It never throws back to the signup; a failure is a row status and a log line.

It fires once per person, ever (the row's `user_id` is unique). Grandfathered people and anyone who finished before 070 (backfilled as `skipped`) never alert. It compiles in no schema ceiling, so `check-release-ceiling` has nothing to check for it.

## Settings (names only; values are never in the repo, the logs or chat)

| Where | Name | Set by |
|------|------|------|
| Function secret | `BREVO_API_KEY` (a new Brevo key named `gtho-signup-alert`) | Tim |
| Function secret | `ORCH_SIGNUP_WEBHOOK_URL`, `ORCH_SIGNUP_WEBHOOK_SECRET` | Orchestrator |
| Platform | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase (already present) |
| Vault | `signup_alert_function_url`, `signup_alert_trigger_secret` | Executor, during Tim's go-live card (step 9) |

A missing function secret makes that channel `not_configured` (the other still goes). Missing Vault entries mean the trigger records `not_configured` on both channels and makes no call.

## Go-live (Tim's card, in this order; nothing here is done by Build)

1. **Brevo:** confirm the account and the verified sender no-reply@getthehayout.com; create a new API key named `gtho-signup-alert`.
2. **Backup:** take and verify `gtho-v2-prod-<date>-pre-070`.
3. **Apply 070:** run the read-only `tests/sql/070-signup-alerts-precheck.sql` (expect stamp 69, no table, pg_net available, Vault present; note `expected_skipped`), then apply `supabase/migrations/070_signup_alerts.sql`. Check `select count(*) from public.signup_alerts where email_status = 'skipped';` equals `expected_skipped`.
4. **Release PR:** merge the separate PR that raises the ceiling to 70 and clears `HELD_SCHEMA_VERSIONS` (067 / 068 / 069 pattern); pull main.
5. **Ceiling check:** `node scripts/check-release-ceiling.mjs --function gtho-onboarding` and `--function gtho-mcp` (both must PASS at 70).
6. **Redeploy** gtho-onboarding and gtho-mcp at ceiling 70 (their RUNBOOKs).
7. **Deploy this function** (verify_jwt is off in `supabase/config.toml`; pg_net sends no user JWT):
   ```
   npx -y supabase@2.122.1 functions deploy gtho-signup-alert --project-ref sxkmultsfsmfcijvsauf --no-verify-jwt
   ```
8. **Secrets:** Tim sets `BREVO_API_KEY`; Orchestrator sets `ORCH_SIGNUP_WEBHOOK_SECRET` and `ORCH_SIGNUP_WEBHOOK_URL` (`supabase secrets set NAME=...` typed by the person who owns it, never pasted in chat).
9. **Vault entries** (SQL editor, as postgres):
   ```sql
   select vault.create_secret('https://sxkmultsfsmfcijvsauf.supabase.co/functions/v1/gtho-signup-alert', 'signup_alert_function_url');
   select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'signup_alert_trigger_secret');
   ```
   The trigger secret is generated inside the database and never read out; the function checks it through `public.signup_alert_verify_secret`.
10. **Self-test:** `select public.signup_alert_selftest();` (returns a pg_net request id, creates no account and no row). Then `select status_code from net._http_response where id = <that id>;` must be 200 with `{"email":"sent","orchestrator":"sent"}`; Tim receives the **[TEST]** email; Orchestrator confirms it verified the signature of a `"test": true` payload.
11. **Optional:** one real signup with a test address, then read its row (below).

## Off switch

- Stop all alerts at once, keeping everything else: delete the Vault URL entry (`delete from vault.secrets where name = 'signup_alert_function_url';`). New completions are then recorded `not_configured` and nothing is called.
- Or remove the trigger: `drop trigger if exists signup_alert_on_profile_complete on public.user_profiles;`
- Full removal (Tim's card only): `tests/sql/070-signup-alerts-rollback.sql` (drops the trigger, the four functions and the table; stamps back to 69; pg_net and the Vault entries stay).

## Reading `signup_alerts`

```sql
select id, queued_at, attempts, last_attempt_at, email_status, email_sent_at, email_error, orch_status, orch_sent_at, orch_error
from public.signup_alerts order by queued_at desc limit 20;
```

Statuses: `pending` (queued), `sent`, `failed` (error text is a status code, Brevo's own message or a short reason, at most 200 characters), `not_configured` (a setting or Vault entry missing), `suppressed` (over 30 emails or 30 webhooks in the past hour), `skipped` (finished before 070). The function also logs one line per alert: the alert id, each channel's outcome, attempts and duration (never an address, a name, a key, a header or a URL).

## Sending one again (requeue)

After fixing the cause (for example a corrected key), as the service role or postgres:

```sql
select public.signup_alert_requeue('<alert id>');
```

Channels that are `failed`, `not_configured` or `suppressed` go back to `pending` and the alert is queued again; `sent` and `skipped` channels are never touched, so nothing already delivered goes twice. It returns NULL when there is nothing to send. There is no automatic retry beyond the function's one inline retry.

## A channel stuck in `pending`

A channel stays `pending` when the queued call never reached the function or the function never recorded an outcome (for example the function was down, not yet deployed, or the call timed out). `signup_alert_requeue` does not touch a `pending` channel, so first mark it `failed`, then requeue. As the service role or postgres:

1. Find the stuck rows (still `pending` well after `queued_at`):
   ```sql
   select id, queued_at, attempts, last_attempt_at, email_status, orch_status
   from public.signup_alerts
   where (email_status = 'pending' or orch_status = 'pending') and queued_at < now() - interval '15 minutes'
   order by queued_at;
   ```
2. Check what pg_net got back for the calls around that time. pg_net stores neither the URL nor the alert id, and the request id is not stored on the alert row, so look in a short window around `queued_at`:
   ```sql
   select r.id, r.created, r.status_code, r.timed_out, r.error_msg, left(r.content, 200) as content
   from net._http_response r, public.signup_alerts a
   where a.id = '<alert id>'
     and r.created between a.queued_at - interval '1 minute' and a.queued_at + interval '2 minutes'
   order by abs(extract(epoch from (r.created - a.queued_at)))
   limit 20;
   ```
   Pick the row whose `created` is closest to `queued_at` and whose content is this function's own JSON (`{"email":…,"orchestrator":…}`) or a 401, 404 or 5xx answer. `timed_out` or `error_msg` shows a call that never got an answer. If several rows tie, match them by time to the function's log line for that alert id. If there is no row, no call was made: go on to step 3 (mark failed, then requeue). pg_net keeps responses only about 6 hours by default, so for an older stuck row a missing response means no evidence either way, not that no call was made; use the function's logs instead. Fix the cause (for example deploy the function or correct a setting) before requeueing.
3. Mark the stuck `pending` channel(s) `failed`. `sent` and `skipped` channels are left as they are:
   ```sql
   update public.signup_alerts
   set email_status = case when email_status = 'pending' then 'failed' else email_status end,
       email_error  = case when email_status = 'pending' then 'stuck in pending' else email_error end,
       orch_status  = case when orch_status = 'pending' then 'failed' else orch_status end,
       orch_error   = case when orch_status = 'pending' then 'stuck in pending' else orch_error end
   where id = '<alert id>'
     and (email_status = 'pending' or orch_status = 'pending');
   ```
4. Requeue with the existing function (above):
   ```sql
   select public.signup_alert_requeue('<alert id>');
   ```
   It returns the new pg_net request id. Read the row again (Reading `signup_alerts`) and, if wanted, `select status_code, left(content, 200) from net._http_response where id = <that id>;`.

## Limits

One retry after 1 s per channel, only on a network error, a timeout, 429 or 5xx; each call is cut at 5 s; request body at most 1 KB; webhook body at most 2 KB. `name` and `how_found_other` are typed by an outside person: they are cleaned (control characters and line breaks become a space; 120 / 200 characters) and Orchestrator treats every field as data.
