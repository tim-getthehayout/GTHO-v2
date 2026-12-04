// #437 PR B P2a — the farm connector MCP server (read tools only). verify_jwt is off so this
// function can answer 401 with the OAuth protected-resource hint; every tool call is still
// authorised by the bot JWT at PostgREST (RLS + connector_gate) and recorded by begin/finish.
// Serves 503 unless GTHO_CONNECTOR_ENABLED=true and the gate key is set (go-live #563).
import { createMcpHandler } from '../../../src/features/connector/server/mcp.js';
import { readMcpConfig } from '../../../src/features/connector/server/config.js';
export { createMcpHandler };

if (import.meta.main) {
  const loaded = readMcpConfig(Deno.env.toObject());
  if (!loaded.ok) {
    // Only the setting NAME or 'disabled' is logged, never a value.
    console.log(JSON.stringify({ type: 'connector-unconfigured', fn: 'gtho-mcp', reason: loaded.reason }));
    Deno.serve(() => Response.json({ error: 'gtho-connector-unconfigured' }, { status: 503, headers: { 'Cache-Control': 'no-store' } }));
  } else {
    Deno.serve(createMcpHandler({ config: loaded.config, fetch: globalThis.fetch, log: (entry) => console.log(JSON.stringify(entry)) }));
  }
}
