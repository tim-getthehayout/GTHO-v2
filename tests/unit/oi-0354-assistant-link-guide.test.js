/**
 * @file Settings assistant link, Farm Assistant guide, and public connection-details CORS.
 * The guide text is the connector's; the Settings block stays in farm words.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../src/features/connector/client/api.js', () => ({
  getConnectorApi: async () => null,
}));

import { resolveAssistantLink } from '../../src/features/connector/assistant-link.js';
import { createMcpHandler, PRM_PATH } from '../../src/features/connector/server/mcp.js';
import { FARM_ASSISTANT_GUIDE, FARM_ASSISTANT_GUIDE_VERSION, farmAssistantGuide } from '../../src/features/connector/server/assistant-guide.js';
import { readMcpConfig, TOOL_VERSION } from '../../src/features/connector/server/config.js';
import { TOOL_DEFS, reportGapDescription } from '../../src/features/connector/server/tools.js';
import {
  createFakeSupabase, beginReply, SUPABASE_URL, ANON, GATE,
} from './connector/fake-supabase.js';

const { setLocale } = await import('../../src/i18n/i18n.js');
const en = (await import('../../src/i18n/locales/en.json')).default;
const { renderConnectedAssistantsSection } = await import('../../src/features/connector/connected-assistants.js');

const OP = '00000000-0000-4000-8000-0000000071aa';
const LINK = 'https://mcp.getthehayout.com';
const BASE = 'https://proj.supabase.co';
const FALLBACK = `${BASE}/functions/v1/gtho-mcp`;
const JARGON = /\b(MCP|OAuth|connector URL|resource)\b/i;
const config = readMcpConfig({
  GTHO_CONNECTOR_ENABLED: 'true', GTHO_CONNECTOR_GATE_KEY: GATE, SUPABASE_URL, SUPABASE_ANON_KEY: ANON,
}).config;
const FN = `${SUPABASE_URL}/functions/v1/gtho-mcp`;

const flush = () => new Promise((r) => setTimeout(r, 0));
async function micro() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

let clipboardDescriptor = null;
function installClipboard(writeText) {
  clipboardDescriptor = Object.getOwnPropertyDescriptor(Navigator.prototype, 'clipboard')
    || Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: writeText == null ? undefined : { writeText },
  });
}
function restoreClipboard() {
  if (!clipboardDescriptor) {
    try { delete navigator.clipboard; } catch { /* jsdom leaves it non-configurable */ }
    return;
  }
  try {
    Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
  } catch {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  }
}

function jsonResponse(body, ok = true) {
  return { ok, json: async () => body };
}

beforeAll(() => setLocale('en', en));
beforeEach(() => { document.body.innerHTML = ''; });
afterEach(() => {
  restoreClipboard();
  clipboardDescriptor = null;
  window.getSelection()?.removeAllRanges();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function renderSection(role, deps = {}) {
  const section = renderConnectedAssistantsSection(OP, async () => role, {
    api: { list: async () => ({ connections: [] }) },
    confirmFn: () => false,
    resolveAssistantLink: async () => LINK,
    ...deps,
  });
  document.body.appendChild(section);
  return section;
}

describe('assistant link helper', () => {
  it('uses an advertised https resource and trims a trailing slash', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ resource: 'https://mcp.getthehayout.com///' }));
    await expect(resolveAssistantLink({ envUrl: `${BASE}/`, fetchFn })).resolves.toBe(LINK);
    expect(fetchFn).toHaveBeenCalledWith(
      `${BASE}/functions/v1/gtho-mcp/.well-known/oauth-protected-resource`,
      expect.objectContaining({ method: 'GET', credentials: 'omit' }),
    );
    const init = fetchFn.mock.calls[0][1];
    expect(JSON.stringify(init.headers).toLowerCase()).not.toContain('cookie');
    expect(init.headers.Authorization).toBeUndefined();
  });

  it('falls back when the resource is not https, the JSON is bad, or the network fails', async () => {
    const cases = [
      async () => jsonResponse({ resource: 'http://mcp.getthehayout.com' }),
      async () => jsonResponse({ resource: 'not a url' }),
      async () => jsonResponse({}),
      async () => ({ ok: true, json: async () => { throw new SyntaxError('bad'); } }),
      async () => jsonResponse({ resource: LINK }, false),
      async () => { throw new TypeError('network'); },
    ];
    for (const fetchFn of cases) {
      await expect(resolveAssistantLink({ envUrl: BASE, fetchFn })).resolves.toBe(FALLBACK);
    }
  });

  it('falls back when the lookup times out at 4 seconds', async () => {
    vi.useFakeTimers();
    const fetchFn = vi.fn((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    let settled = false;
    const pending = resolveAssistantLink({ envUrl: BASE, fetchFn }).then((value) => {
      settled = true;
      return value;
    });
    await vi.advanceTimersByTimeAsync(3999);
    await micro();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBe(FALLBACK);
  });

  it('returns null and does not fetch when the Supabase URL is missing', async () => {
    const fetchFn = vi.fn();
    await expect(resolveAssistantLink({ envUrl: '', fetchFn })).resolves.toBeNull();
    await expect(resolveAssistantLink({ envUrl: '   ', fetchFn })).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
    vi.stubEnv('VITE_SUPABASE_URL', '');
    await expect(resolveAssistantLink({ fetchFn })).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('Connected assistants assistant link', () => {
  const blockOf = (section) => section.querySelector('[data-testid="connector-link-block"]');

  it('shows the block to the owner and an admin, including an empty list, a failed load and unavailable', async () => {
    for (const role of ['owner', 'admin']) {
      document.body.innerHTML = '';
      const section = renderSection(role);
      await flush();
      await flush();
      const block = blockOf(section);
      expect(block, role).not.toBeNull();
      expect(block.querySelector('[data-testid="connector-link"]').textContent).toBe(LINK);
      expect(block.querySelector('[data-testid="connector-copy-link"]').textContent).toBe(en.connector.copyLink);
      expect(block.querySelector('[data-testid="connector-copy-link"]').type).toBe('button');
      expect(block.querySelector('[data-testid="connector-copy-link"]').className).toBe('btn btn-outline btn-sm');
      expect(block.querySelector('[aria-live="polite"]')).not.toBeNull();
      expect(block.textContent).toContain(en.connector.linkLabel);
      expect(block.textContent).toContain(en.connector.linkHint);
      const link = block.querySelector('[data-testid="connector-link"]');
      // The address itself may contain the host name. The words around it stay in farm language.
      const spoken = [
        en.connector.linkLabel,
        block.querySelector('[data-testid="connector-copy-link"]').textContent,
        block.querySelector('[aria-live="polite"]').textContent,
        en.connector.linkHint,
      ].join('\n');
      expect(spoken).not.toMatch(JARGON);
      expect(link.style.userSelect).toBe('all');
      expect(link.style.overflowWrap).toBe('anywhere');
      const intro = section.querySelector(':scope > .form-hint');
      expect(intro.nextElementSibling).toBe(block);
      expect(block.nextElementSibling?.getAttribute('data-testid')).toBe('connector-share-member-names-field');
      expect(section.querySelector('[data-testid="connector-empty"]')).not.toBeNull();
    }

    document.body.innerHTML = '';
    const failed = renderSection('owner', { api: { list: async () => { throw new Error('down'); } } });
    await flush();
    await flush();
    expect(blockOf(failed)).not.toBeNull();
    expect(failed.querySelector('[data-testid="connector-list"]').textContent).toBe(en.connector.loadFailed);
    expect(failed.querySelector('.auth-error')).toBeNull();

    document.body.innerHTML = '';
    const down = renderSection('owner', { api: undefined });
    await flush();
    await flush();
    expect(blockOf(down)).not.toBeNull();
    expect(down.querySelector('[data-testid="connector-list"]').textContent).toBe(en.connector.unavailable);

    document.body.innerHTML = '';
    const row = renderSection('owner', {
      api: { list: async () => ({ connections: [{ id: 'c1', kind: 'farm_assistant', label: 'Farm Assistant', client: 'grok_bot', created_by_name: 'Pat', created_at: '2026-12-01T00:00:00Z', last_used_at: null, revoked_at: '2026-12-02T00:00:00Z', auth_revoked_at: '2026-12-02T00:00:00Z', access_level: 'look_only' }] }) },
    });
    await flush();
    await flush();
    expect(blockOf(row)).not.toBeNull();
    expect(row.querySelector('[data-testid="connector-row"]')).not.toBeNull();
  });

  it('hides the block when the link cannot be resolved, and hides the card from a member', async () => {
    const hidden = renderSection('owner', { resolveAssistantLink: async () => null });
    await flush();
    await flush();
    expect(blockOf(hidden)).toBeNull();
    expect(hidden.querySelector('[data-testid="connector-copy-toast"]')).toBeNull();
    expect(hidden.textContent).not.toMatch(JARGON);

    vi.stubEnv('VITE_SUPABASE_URL', '');
    const fromEnv = renderConnectedAssistantsSection(OP, async () => 'owner', {
      api: { list: async () => ({ connections: [] }) },
    });
    document.body.appendChild(fromEnv);
    await flush();
    await flush();
    expect(blockOf(fromEnv)).toBeNull();

    for (const role of ['team_member', 'bot', null]) {
      const resolveLink = vi.fn(async () => LINK);
      const section = renderSection(role, { resolveAssistantLink: resolveLink });
      await flush();
      expect(section.isConnected).toBe(false);
      expect(document.querySelector('[data-testid="connector-link-block"]')).toBeNull();
      expect(resolveLink).not.toHaveBeenCalled();
    }
  });

  it('copies on success: Copied for 2 seconds, toast and the live region', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    installClipboard(writeText);
    const section = renderSection('admin');
    await flush();
    await flush();
    const button = section.querySelector('[data-testid="connector-copy-link"]');
    const live = section.querySelector('[aria-live="polite"]');
    vi.useFakeTimers();
    button.click();
    await micro();
    expect(writeText).toHaveBeenCalledWith(LINK);
    expect(button.textContent).toBe(en.connector.copied);
    expect(live.textContent).toBe(en.connector.copied);
    expect(document.querySelector('[data-testid="connector-copy-toast"]').textContent).toBe(en.connector.copied);
    await vi.advanceTimersByTimeAsync(1999);
    expect(button.textContent).toBe(en.connector.copied);
    await vi.advanceTimersByTimeAsync(1);
    expect(button.textContent).toBe(en.connector.copyLink);
  });

  it('a rejected write or a missing clipboard toasts the failure and selects the link', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    installClipboard(writeText);
    const section = renderSection('owner');
    await flush();
    await flush();
    const button = section.querySelector('[data-testid="connector-copy-link"]');
    const link = section.querySelector('[data-testid="connector-link"]');
    button.click();
    await flush();
    expect(button.textContent).toBe(en.connector.copyLink);
    expect(document.querySelector('[data-testid="connector-copy-toast"]').textContent).toBe(en.connector.copyFailed);
    expect(window.getSelection().toString()).toBe(LINK);
    expect(link.textContent).toBe(LINK);

    document.body.innerHTML = '';
    window.getSelection().removeAllRanges();
    installClipboard(null);
    const again = renderSection('admin');
    await flush();
    await flush();
    again.querySelector('[data-testid="connector-copy-link"]').click();
    await flush();
    expect(again.querySelector('[data-testid="connector-copy-link"]').textContent).toBe(en.connector.copyLink);
    expect(document.querySelector('[data-testid="connector-copy-toast"]').textContent).toBe(en.connector.copyFailed);
    expect(window.getSelection().toString()).toBe(LINK);
  });

  it('the new strings are the farm words from the brief', () => {
    expect(en.connector.linkLabel).toBe('Assistant link');
    expect(en.connector.copyLink).toBe('Copy assistant link');
    expect(en.connector.copied).toBe('Copied');
    expect(en.connector.copyFailed).toBe("Couldn't copy. Select the link and copy it.");
    expect(en.connector.linkHint).toBe('Paste this link into your assistant app to connect it to your farm. Only the farm owner can approve the connection.');
    for (const key of ['linkLabel', 'copyLink', 'copied', 'copyFailed', 'linkHint']) {
      expect(en.connector[key]).not.toMatch(JARGON);
    }
  });
});

describe('Farm Assistant guide and connection-details CORS', () => {
  function post(body, token = 'bot-jwt') {
    return new Request(FN, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  }
  async function run(fake, request) {
    const handler = createMcpHandler({ config, fetch: fake.fetch, now: () => 1000 });
    const response = await handler(request);
    const text = await response.text();
    return { response, body: text ? JSON.parse(text) : null };
  }

  it('initialize instructions are the guide, which covers first use, feedback, gaps and saving', async () => {
    const fake = createFakeSupabase();
    const { response, body } = await run(fake, post({ jsonrpc: '2.0', id: 7, method: 'initialize', params: { protocolVersion: '2025-06-18' } }));
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(body.result.instructions).toBe(FARM_ASSISTANT_GUIDE);
    expect(FARM_ASSISTANT_GUIDE_VERSION).toBe('4.0.0');
    expect(FARM_ASSISTANT_GUIDE.length).toBeLessThanOrEqual(20000);
    expect(FARM_ASSISTANT_GUIDE).toContain('First-use introduction');
    expect(FARM_ASSISTANT_GUIDE).toContain('file_feedback');
    expect(FARM_ASSISTANT_GUIDE).toContain('report_gap');
    expect(FARM_ASSISTANT_GUIDE).toContain('Look-only');
    expect(FARM_ASSISTANT_GUIDE).toContain('look_only');
    expect(FARM_ASSISTANT_GUIDE).toMatch(/preview/i);
    expect(FARM_ASSISTANT_GUIDE).toContain('explicitly confirms that preview');
    expect(FARM_ASSISTANT_GUIDE).toContain('always showing a preview first and saving only after they say yes');
    const gap = TOOL_DEFS.find((tool) => tool.name === 'report_gap');
    expect(gap.description).toContain('Use this on look-only connections, or when file_feedback is refused.');
    expect(gap.description).toBe(reportGapDescription(true));
    expect(reportGapDescription(false)).toBe('Tell GTHO about something you cannot do yet. Nothing on the farm is changed and no confirm token is issued. Use this on look-only connections, or when file_feedback is refused.');
    expect(FARM_ASSISTANT_GUIDE).toBe(farmAssistantGuide(true));
    expect(farmAssistantGuide(false)).toContain('report_gap saves at once and changes nothing on the farm. Keep asked and reason under 1,000 characters each.');
    const releasedGuide = farmAssistantGuide(true);
    expect(releasedGuide).toContain('(version 4.0.0)');
    expect(releasedGuide).toContain('labeled "Assistant couldn\'t do"');
    expect(releasedGuide).toContain('Keep asked and reason under 1,000 characters each.');
    expect(releasedGuide.length).toBeLessThanOrEqual(20000);
    expect(reportGapDescription(true)).toBe('Tell GTHO about something you cannot do yet. The full asked text and reason go to the GTHO team and are added to the farm\'s Feedback list, labeled "Assistant couldn\'t do"; repeated requests are merged. No other farm record is changed and no confirm token is issued. After it succeeds, tell the farmer that their full request went to the GTHO team and is also in their farm\'s Feedback list. Use this on look-only connections, or when file_feedback is refused.');
  });

  it('context includes assistant_guide for a farm assistant and omits it for onboarding', async () => {
    const farm = createFakeSupabase();
    const farmCall = await run(farm, post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'context', arguments: { intent: 'who am I connected to' } } }));
    const farmEnv = farmCall.body.result.structuredContent;
    expect(farmCall.response.headers.get('access-control-allow-origin')).toBeNull();
    expect(farmEnv.tool_version).toBe('16');
    expect(farmEnv.result.assistant_guide).toEqual({ version: '4.0.0', text: FARM_ASSISTANT_GUIDE });

    const onboarding = createFakeSupabase({
      begin: () => beginReply({ connection: { ...beginReply().connection, kind: 'onboarding' } }),
    });
    const onboardingCall = await run(onboarding, post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'context', arguments: { intent: 'guided setup' } } }));
    const onboardingEnv = onboardingCall.body.result.structuredContent;
    expect(onboardingEnv.connection.kind).toBe('onboarding');
    expect(onboardingEnv.result).not.toHaveProperty('assistant_guide');
    expect(onboardingEnv.tool_version).toBe('16');
    expect(TOOL_VERSION).toBe('16');
  });

  it('sends Access-Control-Allow-Origin: * on metadata GET and OPTIONS only', async () => {
    const fake = createFakeSupabase();
    const metadata = await run(fake, new Request(`${FN}${PRM_PATH}`));
    expect(metadata.response.status).toBe(200);
    expect(metadata.response.headers.get('access-control-allow-origin')).toBe('*');
    expect(metadata.body.resource).toBe(FN);

    const options = await run(fake, new Request(FN, { method: 'OPTIONS' }));
    expect(options.response.status).toBe(204);
    expect(options.response.headers.get('access-control-allow-origin')).toBe('*');
    expect(options.response.headers.get('allow')).toBe('GET, POST, OPTIONS');

    const optionsOnMetadata = await run(fake, new Request(`${FN}${PRM_PATH}`, { method: 'OPTIONS' }));
    expect(optionsOnMetadata.response.headers.get('access-control-allow-origin')).toBe('*');

    const wrongMethod = await run(fake, new Request(FN, { method: 'GET' }));
    expect(wrongMethod.response.status).toBe(405);
    expect(wrongMethod.response.headers.get('access-control-allow-origin')).toBeNull();

    const posted = await run(fake, post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'ping', arguments: {} } }));
    expect(posted.response.headers.get('access-control-allow-origin')).toBeNull();
  });
});
