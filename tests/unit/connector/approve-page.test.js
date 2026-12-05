/**
 * @file #437 PR B P2b (#555) — approve page and the connector API client (fake API / fetch,
 * synthetic ids). The page never calls the OAuth endpoints itself (GO-A′).
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

vi.mock('../../../src/data/schema-release.js', async (original) => ({ ...await original(), RELEASED_SCHEMA_VERSION: 61, HELD_SCHEMA_VERSIONS: [] }));

const { setLocale } = await import('../../../src/i18n/i18n.js');
const enLocale = (await import('../../../src/i18n/locales/en.json')).default;
const store = await import('../../../src/data/store.js');
const FarmSetting = await import('../../../src/entities/farm-setting.js');
const { renderApprovePage, readAuthorizationId } = await import('../../../src/features/connector/approve-page.js');
const { createConnectorApi } = await import('../../../src/features/connector/client/api.js');

const OP = '00000000-0000-4000-8000-0000000071aa';
const FARM1 = '00000000-0000-4000-8000-0000000071b1';
const FARM2 = '00000000-0000-4000-8000-0000000071b2';
const C1 = '00000000-0000-4000-8000-0000000071c1';
const MEMBER = '00000000-0000-4000-8000-0000000071d1';
const members = [{ user_id: MEMBER, display_name: 'Pat Owner', role: 'owner' }];
const flush = () => new Promise((r) => setTimeout(r, 0));
const ok = () => ({ valid: true, errors: [] });

beforeAll(() => setLocale('en', enLocale));
beforeEach(() => {
  store._reset();
  store.add('operations', { id: OP, name: 'Test Farm' }, ok, (r) => r, 'operations');
  document.body.innerHTML = '';
});

function seedSettings() {
  for (const [id, farmId] of [['fs1', FARM1], ['fs2', FARM2]]) {
    store.add('farmSettings', FarmSetting.create({ id, farmId, operationId: OP }), FarmSetting.validate, FarmSetting.toSupabaseShape, 'farm_settings');
  }
}

describe('connector API client', () => {
  it('sends the caller\'s own JWT and the snake_case body; surfaces the server error code', async () => {
    const calls = [];
    const api = createConnectorApi({
      supabaseUrl: 'https://local-stack.test/', anonKey: 'anon', getAccessToken: async () => 'person-jwt',
      fetch: async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify({ error: 'owner-required' }), { status: 403 }); },
    });
    await expect(api.connect({
      operationId: OP, authorizationId: 'authz_x_0001', label: 'Farm Assistant',
      accessLevel: 'look_only', memberUserId: MEMBER,
    })).rejects.toMatchObject({ status: 403, code: 'owner-required' });
    expect(calls[0].url).toBe('https://local-stack.test/functions/v1/gtho-connector-provision');
    expect(calls[0].init.headers.authorization).toBe('Bearer person-jwt');
    expect(JSON.parse(calls[0].init.body)).toEqual({
      operation_id: OP, authorization_id: 'authz_x_0001', label: 'Farm Assistant',
      access_level: 'look_only', member_user_id: MEMBER,
    });
  });
});

describe('approve page', () => {
  const loc = { hash: '#/oauth/consent?authorization_id=authz_test_0001', search: '' };
  const pageDeps = (extra = {}) => ({ getMembers: async () => members, loc, ...extra });

  it('reads the authorization id from the hash or the query', () => {
    expect(readAuthorizationId(loc)).toBe('authz_test_0001');
    expect(readAuthorizationId({ hash: '', search: '?authorization_id=abc12345' })).toBe('abc12345');
    expect(readAuthorizationId({ hash: '#/oauth/consent', search: '' })).toBeNull();
  });

  it('owner approves with the default label; the page itself never calls OAuth; follows the redirect', async () => {
    const api = { connect: vi.fn(async () => ({ redirect_url: 'https://client.example.test/cb?code=1' })) };
    const redirect = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const c = document.createElement('div');
    renderApprovePage(c, pageDeps({ api, getRole: async () => 'owner', redirect }));
    await flush();
    expect(c.querySelector('[data-testid="connector-approve-label"]').value).toBe('Farm Assistant');
    expect(c.querySelector('[data-testid="connector-approve-look-only"]').checked).toBe(true);
    expect(c.querySelector('[data-testid="connector-approve-can-save"]').checked).toBe(false);
    expect(c.textContent).toContain('Test Farm');
    c.querySelector('[data-testid="connector-approve-btn"]').click();
    await flush();
    expect(api.connect).not.toHaveBeenCalled();
    expect(c.querySelector('[data-testid="connector-approve-status"]').textContent).toBe(enLocale.connector.errMemberRequired);
    c.querySelector('[data-testid="connector-approve-member"]').value = MEMBER;
    c.querySelector('[data-testid="connector-approve-btn"]').click();
    await flush();
    expect(api.connect).toHaveBeenCalledWith({
      operationId: OP, authorizationId: 'authz_test_0001', label: 'Farm Assistant',
      accessLevel: 'look_only', memberUserId: MEMBER,
    });
    expect(redirect).toHaveBeenCalledWith('https://client.example.test/cb?code=1');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(c.textContent).not.toContain('authz_test_0001');
    fetchSpy.mockRestore();
  });

  it('the label is editable; server refusals show a plain message', async () => {
    const api = { connect: vi.fn(async () => { throw Object.assign(new Error('x'), { code: 'label-taken' }); }) };
    const c = document.createElement('div');
    renderApprovePage(c, pageDeps({ api, getRole: async () => 'owner', redirect: vi.fn() }));
    await flush();
    c.querySelector('[data-testid="connector-approve-label"]').value = 'Barn Helper';
    c.querySelector('[data-testid="connector-approve-member"]').value = MEMBER;
    c.querySelector('[data-testid="connector-approve-can-save"]').checked = true;
    c.querySelector('[data-testid="connector-approve-look-only"]').checked = false;
    c.querySelector('[data-testid="connector-approve-btn"]').click();
    await flush();
    expect(api.connect.mock.calls[0][0]).toMatchObject({ label: 'Barn Helper', accessLevel: 'can_save', memberUserId: MEMBER });
    expect(c.querySelector('[data-testid="connector-approve-status"]').textContent).toBe(enLocale.connector.errLabelTaken);
  });

  it('admins and team members get no approve control; deny calls nothing', async () => {
    for (const role of ['admin', 'team_member', null]) {
      const c = document.createElement('div');
      renderApprovePage(c, pageDeps({ api: { connect: vi.fn() }, getRole: async () => role }));
      await flush();
      expect(c.querySelector('[data-testid="connector-approve-btn"]')).toBeNull();
      expect(c.querySelector('[data-testid="connector-approve-not-owner"]')).not.toBeNull();
    }
    const api = { connect: vi.fn() };
    const c = document.createElement('div');
    renderApprovePage(c, pageDeps({ api, getRole: async () => 'owner' }));
    await flush();
    c.querySelector('[data-testid="connector-deny-btn"]').click();
    expect(api.connect).not.toHaveBeenCalled();
    expect(c.querySelector('[data-testid="connector-denied"]')).not.toBeNull();
  });
});

