// Deno-only serving for the two owner connector functions. Values are read from the function
// environment and never logged; only a setting NAME or 'disabled' is.
import { readAdminConfig, readAdminOrigins } from '../../../src/features/connector/server/config.js';
import { withCors, json } from '../../../src/features/assistant/server/http.js';

export function serveConnectorAdmin(name, factory) {
  const env = Deno.env.toObject();
  const loaded = readAdminConfig(env);
  if (!loaded.ok) {
    console.log(JSON.stringify({ type: 'connector-unconfigured', fn: name, reason: loaded.reason }));
    return Deno.serve(withCors(readAdminOrigins(env), async () => json({ error: 'gtho-connector-unconfigured' }, 503)));
  }
  const handler = factory({ config: loaded.config, fetch: globalThis.fetch, log: (entry) => console.log(JSON.stringify({ fn: name, ...entry })) });
  return Deno.serve(withCors(loaded.config.origins, handler));
}
