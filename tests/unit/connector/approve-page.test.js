/**
 * @file #437 PR B P2b (#555) + #653 — approve page (two-step Continue → Approve) and the connector
 * API client (fake API / fetch, synthetic ids). The page never calls the OAuth endpoints itself (GO-A′).
 * #653 follow-up N3 (Design comment 3854): a declared name with markup is inert text on the review screen.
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
const INSPECT = '00000000-0000-4000-8000-0000000071e1';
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
    await expect(api.inspect({
      operationId: OP, authorizationId: 'authz_x_0001', label: 'Farm Assistant',
      accessLevel: 'look_only', memberUserId: MEMBER,
    })).rejects.toMatchObject({ status: 403, code: 'owner-required' });
    expect(calls[0].url).toBe('https://local-stack.test/functions/v1/gtho-connector-provision');
    expect(calls[0].init.headers.authorization).toBe('Bearer person-jwt');
    expect(JSON.parse(calls[0].init.body)).toEqual({
      action: 'inspect', operation_id: OP, authorization_id: 'authz_x_0001', label: 'Farm Assistant',
      access_level: 'look_only', member_user_id: MEMBER,
    });
    await expect(api.approve(OP, INSPECT)).rejects.toMatchObject({ code: 'owner-required' });
    await expect(api.deny(OP, INSPECT)).rejects.toMatchObject({ code: 'owner-required' });
    expect(calls.slice(1).map((c) => JSON.parse(c.init.body))).toEqual([
      { action: 'approve', operation_id: OP, inspect_id: INSPECT },
      { action: 'deny', operation_id: OP, inspect_id: INSPECT },
    ]);
    // The browser never sends an authorization id on the confirm step.
    expect(calls.slice(1).every((c) => !c.init.body.includes('authorization_id'))).toBe(true);
  });
});

describe('approve page', () => {
  const loc = { hash: '#/oauth/consent?authorization_id=authz_test_0001', search: '' };
  const pageDeps = (extra = {}) => ({ getMembers: async () => members, loc, ...extra });
  const q = (c, id) => c.querySelector(`[data-testid="${id}"]`);
  const reviewReply = { inspect_id: INSPECT, client_name: 'Cursor', redirect_host: 'www.cursor.com', client: 'grok_bot' };
  const fakeApi = (over = {}) => ({
    inspect: vi.fn(async () => reviewReply),
    approve: vi.fn(async () => ({ redirect_url: 'https://client.example.test/cb?code=1' })),
    deny: vi.fn(async () => ({ denied: true })),
    ...over,
  });
  const openFirstScreen = async (api, extra = {}) => {
    const c = document.createElement('div');
    renderApprovePage(c, pageDeps({ api, getRole: async () => 'owner', redirect: vi.fn(), ...extra }));
    await flush();
    return c;
  };
  const continueToReview = async (c, memberId = MEMBER) => {
    q(c, 'connector-approve-member').value = memberId;
    q(c, 'connector-continue-btn').click();
    await flush();
  };

  it('reads the authorization id from the hash or the query', () => {
    expect(readAuthorizationId(loc)).toBe('authz_test_0001');
    expect(readAuthorizationId({ hash: '', search: '?authorization_id=abc12345' })).toBe('abc12345');
    expect(readAuthorizationId({ hash: '#/oauth/consent', search: '' })).toBeNull();
  });

  it('first screen: label hint, account-wide note, Look only default, Continue (not Approve); nothing is called yet (S7)', async () => {
    const api = fakeApi();
    const c = await openFirstScreen(api);
    expect(q(c, 'connector-approve-label').value).toBe('Farm Assistant');
    expect(q(c, 'connector-approve-look-only').checked).toBe(true);
    expect(q(c, 'connector-approve-can-save').checked).toBe(false);
    expect(c.textContent).toContain('Test Farm');
    expect(q(c, 'connector-label-hint').textContent).toBe(enLocale.connector.labelHint);
    expect(q(c, 'connector-label-hint').textContent).toMatch(/account, not for one chat/);
    expect(q(c, 'connector-account-note').textContent).toBe(enLocale.connector.accountNote);
    expect(q(c, 'connector-account-note').textContent).toMatch(/every assistant on that account/);
    expect(q(c, 'connector-approve-next').textContent).toBe(enLocale.connector.approveNext);
    expect(q(c, 'connector-continue-btn').textContent).toBe('Continue');
    expect(q(c, 'connector-approve-btn')).toBeNull();
    expect(api.inspect).not.toHaveBeenCalled();
  });

  it('Continue needs a member; then shows the declared name and host, the self-declared warning and the account-wide note BEFORE any approve', async () => {
    const api = fakeApi();
    const redirect = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const c = await openFirstScreen(api, { redirect });
    q(c, 'connector-continue-btn').click();
    await flush();
    expect(api.inspect).not.toHaveBeenCalled();
    expect(q(c, 'connector-approve-status').textContent).toBe(enLocale.connector.errMemberRequired);

    q(c, 'connector-approve-label').value = 'Barn Helper';
    await continueToReview(c);
    expect(api.inspect).toHaveBeenCalledWith({
      operationId: OP, authorizationId: 'authz_test_0001', label: 'Barn Helper', accessLevel: 'look_only', memberUserId: MEMBER,
    });
    expect(api.approve).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
    expect(q(c, 'connector-review-title').textContent).toBe(enLocale.connector.reviewTitle);
    expect(q(c, 'connector-review-name').textContent).toBe('Declared name: Cursor');
    expect(q(c, 'connector-review-host').textContent).toBe('Address it will return to: www.cursor.com');
    expect(q(c, 'connector-self-declared').textContent).toBe(enLocale.connector.selfDeclaredWarning);
    expect(q(c, 'connector-self-declared').textContent).toMatch(/declared by the assistant, not verified by GTHO/);
    expect(q(c, 'connector-account-note').textContent).toBe(enLocale.connector.accountNote);
    expect(c.textContent).toContain('Test Farm');
    expect(c.textContent).toContain('Barn Helper');
    expect(c.textContent).toContain(enLocale.connector.accessLookOnly);
    expect(c.textContent).toContain(enLocale.connector.disconnectNote);
    expect(q(c, 'connector-continue-btn')).toBeNull();
    expect(q(c, 'connector-approve-btn')).not.toBeNull();
    expect(q(c, 'connector-deny-btn')).not.toBeNull();
    // The page itself never calls OAuth (GO-A′) and never shows the authorization id.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(c.textContent).not.toContain('authz_test_0001');
    fetchSpy.mockRestore();
  });

  it('Approve sends only the inspect id and follows the redirect', async () => {
    const api = fakeApi();
    const redirect = vi.fn();
    const c = await openFirstScreen(api, { redirect });
    await continueToReview(c);
    q(c, 'connector-approve-btn').click();
    await flush();
    expect(api.approve).toHaveBeenCalledWith(OP, INSPECT);
    expect(redirect).toHaveBeenCalledWith('https://client.example.test/cb?code=1');
    expect(c.textContent).not.toContain('authz_test_0001');
  });

  it('renders a declared name that contains markup as inert text on the review screen (N3)', async () => {
    const name = '<img onerror="alert(1)" src=x><script>alert(1)</script>';
    const api = fakeApi({ inspect: vi.fn(async () => ({ inspect_id: INSPECT, client_name: name, redirect_host: 'www.cursor.com', client: 'other' })) });
    const c = await openFirstScreen(api);
    await continueToReview(c);
    const node = q(c, 'connector-review-name');
    expect(node.textContent).toBe(`Declared name: ${name}`);
    expect(node.querySelector('img')).toBeNull();
    expect(node.querySelector('script')).toBeNull();
    expect(c.querySelectorAll('img, script, iframe')).toHaveLength(0);
  });

  it('shows an unknown host plainly, and the can_save choice made on the first screen', async () => {
    const api = fakeApi({ inspect: vi.fn(async () => ({ inspect_id: INSPECT, client_name: 'Grok Bot', redirect_host: null, client: 'other' })) });
    const c = await openFirstScreen(api);
    q(c, 'connector-approve-can-save').checked = true;
    q(c, 'connector-approve-look-only').checked = false;
    await continueToReview(c);
    expect(q(c, 'connector-review-host').textContent).toBe('Address it will return to: unknown');
    expect(c.textContent).toContain(enLocale.connector.accessCanSave);
    expect(api.inspect.mock.calls[0][0]).toMatchObject({ accessLevel: 'can_save' });
  });

  it('server refusals show a plain message: Continue can be retried; a failed Approve ends the screen', async () => {
    const api = fakeApi({ inspect: vi.fn(async () => { throw Object.assign(new Error('x'), { code: 'label-taken' }); }) });
    const c = await openFirstScreen(api);
    await continueToReview(c);
    expect(q(c, 'connector-approve-status').textContent).toBe(enLocale.connector.errLabelTaken);
    expect(q(c, 'connector-continue-btn').disabled).toBe(false);

    const refused = fakeApi({ approve: vi.fn(async () => { throw Object.assign(new Error('x'), { code: 'authorization-unavailable' }); }) });
    const c2 = await openFirstScreen(refused);
    await continueToReview(c2);
    q(c2, 'connector-approve-btn').click();
    await flush();
    expect(q(c2, 'connector-approve-status').textContent).toBe(enLocale.connector.errExpired);
    expect(q(c2, 'connector-approve-btn')).toBeNull();

    const blocked = fakeApi({ inspect: vi.fn(async () => { throw Object.assign(new Error('x'), { code: 'client-not-allowed' }); }) });
    const c3 = await openFirstScreen(blocked);
    await continueToReview(c3);
    expect(q(c3, 'connector-approve-status').textContent).toBe(enLocale.connector.errClient);
  });

  it('an owner function not yet redeployed (one-step reply with a redirect) still ends in the redirect', async () => {
    const api = fakeApi({ inspect: vi.fn(async () => ({ redirect_url: 'https://client.example.test/cb?code=2', label: 'Farm Assistant' })) });
    const redirect = vi.fn();
    const c = await openFirstScreen(api, { redirect });
    await continueToReview(c);
    expect(redirect).toHaveBeenCalledWith('https://client.example.test/cb?code=2');
    expect(api.approve).not.toHaveBeenCalled();
  });

  it('Deny on the first screen calls nothing; Deny after Continue calls the server deny and shows Not connected', async () => {
    const api = fakeApi();
    const c = await openFirstScreen(api);
    q(c, 'connector-deny-btn').click();
    expect(api.inspect).not.toHaveBeenCalled();
    expect(api.deny).not.toHaveBeenCalled();
    expect(q(c, 'connector-denied')).not.toBeNull();

    const c2 = await openFirstScreen(api);
    await continueToReview(c2);
    q(c2, 'connector-deny-btn').click();
    await flush();
    expect(api.deny).toHaveBeenCalledWith(OP, INSPECT);
    expect(api.approve).not.toHaveBeenCalled();
    expect(q(c2, 'connector-denied')).not.toBeNull();
  });

  it('admins and team members get no continue or approve control', async () => {
    for (const role of ['admin', 'team_member', null]) {
      const c = document.createElement('div');
      renderApprovePage(c, pageDeps({ api: fakeApi(), getRole: async () => role }));
      await flush();
      expect(q(c, 'connector-continue-btn')).toBeNull();
      expect(q(c, 'connector-approve-btn')).toBeNull();
      expect(q(c, 'connector-approve-not-owner')).not.toBeNull();
    }
  });
});
