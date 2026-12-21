/**
 * @file #437 PR B P2a (#554) — `gtho-mcp` transport: MCP over Streamable HTTP (JSON responses,
 * no server-initiated stream), OAuth protected-resource metadata pointing at the Supabase Auth
 * OAuth server, bearer bot JWT on every request. Brief: BOT_CONNECTOR_PR_B_2026-12-04.md §4.
 *
 * The function never uses the service role. Every PostgREST/RPC call carries the bot JWT and
 * x-gtho-connector-key; the database (connector_caller, RLS, connector_gate) decides the rest.
 */
import { CONNECTOR_VERSION, MCP_SERVER_NAME } from './config.js';
import { FARM_ASSISTANT_GUIDE } from './assistant-guide.js';
import { TOOL_DEFS, runToolCall, UnknownToolError } from './tools.js';
import { createBotDb, RestError } from './rest.js';

export const PROTOCOL_VERSIONS = Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26']);
export const PRM_PATH = '/.well-known/oauth-protected-resource';
const MAX_BODY_BYTES = 262144;

const baseHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
/** Public connection details only. Tool-call POST replies and 405 responses do not send this. */
const PUBLIC_CORS = { 'Access-Control-Allow-Origin': '*' };
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { ...baseHeaders, 'Content-Type': 'application/json', ...headers },
});
const rpcResult = (id, result) => json({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message, status = 200) => json({ jsonrpc: '2.0', id: id ?? null, error: { code, message } }, status);

export function protectedResourceMetadata(config) {
  return {
    resource: config.resourceUrl,
    authorization_servers: [`${config.supabaseUrl}/auth/v1`],
    bearer_methods_supported: ['header'],
    resource_name: 'GTHO farm connector',
  };
}

function unauthorized(config, error) {
  const params = [`resource_metadata="${config.resourceUrl}${PRM_PATH}"`];
  if (error) params.push(`error="${error}"`);
  return json({ error: error || 'unauthorized' }, 401, { 'WWW-Authenticate': `Bearer ${params.join(', ')}` });
}

async function readBody(request) {
  const type = request.headers.get('content-type')?.split(';')[0].trim();
  if (type !== 'application/json') return { error: 'json-required' };
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return { error: 'too-large' };
  try { return { message: JSON.parse(text) }; } catch { return { error: 'parse' }; }
}

/**
 * @param {{config: {supabaseUrl: string, anonKey: string, gateKey: string, resourceUrl: string},
 *          fetch: typeof fetch, now?: () => number, log?: (entry: object) => void}} deps
 */
export function createMcpHandler({ config, fetch: fetchFn, now = () => Date.now(), log = () => {} }) {
  return async (request) => {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname.endsWith(PRM_PATH)) return json(protectedResourceMetadata(config), 200, PUBLIC_CORS);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { Allow: 'GET, POST, OPTIONS', ...PUBLIC_CORS } });
    }
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });

    const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') || '');
    if (!match) return unauthorized(config, null);
    const token = match[1];

    const body = await readBody(request);
    if (body.error === 'json-required') return rpcError(null, -32700, 'Content-Type must be application/json', 415);
    if (body.error === 'too-large') return rpcError(null, -32600, 'Request too large', 413);
    if (body.error) return rpcError(null, -32700, 'Parse error', 400);
    const msg = body.message;
    if (Array.isArray(msg) || !msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return rpcError(msg?.id, -32600, 'Invalid request', 400);
    }
    const isNotification = !Object.hasOwn(msg, 'id');
    if (isNotification || msg.method.startsWith('notifications/')) return new Response(null, { status: 202, headers: baseHeaders });

    const db = createBotDb({ fetch: fetchFn, supabaseUrl: config.supabaseUrl, anonKey: config.anonKey, gateKey: config.gateKey, token });

    // Non-tool methods still need a live token, so a client with an expired one starts OAuth.
    if (msg.method !== 'tools/call') {
      const ok = await tokenIsLive(fetchFn, config, token);
      if (!ok) return unauthorized(config, 'invalid_token');
    }

    switch (msg.method) {
      case 'initialize': {
        const asked = msg.params?.protocolVersion;
        return rpcResult(msg.id, {
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: MCP_SERVER_NAME, title: 'GTHO farm connector', version: CONNECTOR_VERSION },
          instructions: FARM_ASSISTANT_GUIDE,
        });
      }
      case 'ping': return rpcResult(msg.id, {});
      case 'tools/list': return rpcResult(msg.id, { tools: TOOL_DEFS });
      case 'tools/call': {
        const name = msg.params?.name;
        try {
          const out = await runToolCall({ name, args: msg.params?.arguments, db, now });
          if (out.authFailure) return unauthorized(config, 'invalid_token');
          return rpcResult(msg.id, {
            content: [{ type: 'text', text: JSON.stringify(out.envelope) }],
            structuredContent: out.envelope,
            isError: out.isError,
          });
        } catch (err) {
          if (err instanceof UnknownToolError) return rpcError(msg.id, -32602, err.message);
          if (err instanceof RestError && err.status === 401) return unauthorized(config, 'invalid_token');
          // Codes only; never a token, key or row.
          log({ type: 'gtho-mcp-error', tool: typeof name === 'string' ? name.slice(0, 64) : null, status: err?.status ?? null, code: err?.code ?? null });
          return rpcError(msg.id, -32603, 'Internal error');
        }
      }
      default: return rpcError(msg.id, -32601, 'Method not found');
    }
  };
}

async function tokenIsLive(fetchFn, config, token) {
  const res = await fetchFn(`${config.supabaseUrl}/auth/v1/user`, {
    method: 'GET', headers: { apikey: config.anonKey, Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  await res.text().catch(() => '');
  return res.ok;
}
