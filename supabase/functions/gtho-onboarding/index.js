// #437 PR D D1b — the in-app onboarding assistant's server: eligibility, guided-setup sessions and
// the farm-pinned hosted login (brief session_briefs/ONBOARDING_PR_D_2026-12-06.md §3.1–§3.3, §12).
// Verified Supabase JWT on every request. Serves 503 until the go-live settings exist (Tim cards
// G2–G5); GTHO_ONBOARDING_ENABLED is the kill switch. Values are never logged; only a setting NAME is.
// 0.4.0 (§18.4): turn accepts kickoff:true with no text, so the assistant speaks first on a
// brand-new chat (once per session; no user row; 409 kickoff-not-needed once a user or assistant
// turn exists; 400 kickoff-invalid with text). Same I1 order, lock, reservation and metering as a
// normal turn. Needs a redeploy on a Tim go-live card.
// 0.7.0 (#437 PR D Phase 2 D3a, held): upload gate and caps in config; uploads stay off until 067
// is applied and the schema ceiling reaches 67.
// 0.6.0 (guided setup PR C): the setup prompt is loaded per turn from the private Storage bucket
// (session pin, else active, else the bundled copy); see RUNBOOK.md section 5. Redeploy on a Tim card.
// 0.12.0 (guided-setup 60-day window, released): schema 71 is released, so a new session lasts 60 days
// and extend is capped at 60 days from the start. The handler reads isGuidedSetup60DayReleased; this
// file passes no flag. The deployed function picks that up on the gtho-onboarding redeploy (Tim card).
import { createOnboardingHandler } from '../../../src/features/onboarding/server/handler.js';
import { readOnboardingConfig, readOnboardingOrigins, ONBOARDING_FUNCTION } from '../../../src/features/onboarding/server/config.js';
import { withCors, json } from '../../../src/features/assistant/server/http.js';
export { createOnboardingHandler };

if (import.meta.main) {
  const env = Deno.env.toObject();
  const loaded = readOnboardingConfig(env);
  if (!loaded.ok) {
    console.log(JSON.stringify({ type: 'onboarding-unconfigured', fn: ONBOARDING_FUNCTION, reason: loaded.reason }));
    Deno.serve(withCors(readOnboardingOrigins(env), async () => json({ error: 'gtho-onboarding-unconfigured' }, 503)));
  } else {
    const handler = createOnboardingHandler({ config: loaded.config, fetch: globalThis.fetch, log: (entry) => console.log(JSON.stringify({ fn: ONBOARDING_FUNCTION, ...entry })) });
    Deno.serve(withCors(loaded.config.origins, handler));
  }
}
