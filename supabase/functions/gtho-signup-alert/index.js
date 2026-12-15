// Signup alert (brief design-scratch/SIGNUP_ALERT_2026-12-14.md §5): emails Tim and signs a webhook to
// Orchestrator when a new person finishes the profile questions. Called only by pg_net from migration
// 070's trigger and self-test. verify_jwt is off (pg_net sends no user JWT); the Vault trigger secret in
// x-gtho-signup-alert-secret is checked through signup_alert_verify_secret before anything else, and a
// missing or wrong header gets 401 with no detail. Operating notes: RUNBOOK.md beside this file.
import { createSignupAlertHandler, createServiceDb } from './handler.js';
export { createSignupAlertHandler, createServiceDb };

if (import.meta.main) {
  const env = Deno.env.toObject();
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!env.SUPABASE_URL || !serviceKey) {
    // Only the setting NAME is logged, never a value.
    console.log(JSON.stringify({ type: 'signup-alert-unconfigured', reason: 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY' }));
    Deno.serve(() => Response.json({ error: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } }));
  } else {
    Deno.serve(createSignupAlertHandler({
      env,
      db: createServiceDb({ supabaseUrl: env.SUPABASE_URL, serviceKey, fetch: globalThis.fetch }),
      fetch: globalThis.fetch,
      log: (entry) => console.log(JSON.stringify(entry)),
    }));
  }
}
