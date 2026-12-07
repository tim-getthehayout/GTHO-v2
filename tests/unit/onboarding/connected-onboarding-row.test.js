/**
 * @file #437 PR D D1b-2 slice 4 — the onboarding connection under Connected assistants (brief
 * §3.3): "GTHO Onboarding (in this app)", no access switch, its Disconnect is the owner's End.
 * Unchanged until schema 65 is released. Fake APIs, synthetic ids.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

const { setLocale } = await import('../../../src/i18n/i18n.js');
const enLocale = (await import('../../../src/i18n/locales/en.json')).default;
const store = await import('../../../src/data/store.js');
const { renderConnectedAssistantsSection } = await import('../../../src/features/connector/connected-assistants.js');

const OP = '00000000-0000-4000-8000-0000000072aa';
const ROW = { id: '00000000-0000-4000-8000-0000000072c1', kind: 'onboarding', label: 'GTHO Onboarding', client: 'gtho_hosted', created_by_name: 'Pat', created_at: '2026-12-07T00:00:00Z', last_used_at: null, revoked_at: null, revoke_reason: null, auth_revoked_at: null, access_level: 'can_save', member_name: 'Pat' };
const flush = async () => { for (let i = 0; i < 4; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const q = (root, id) => root.querySelector(`[data-testid="${id}"]`);
const ok = () => ({ valid: true, errors: [] });

beforeAll(() => setLocale('en', enLocale));
beforeEach(() => {
  store._reset();
  store.add('operations', { id: OP, name: 'Test Farm' }, ok, (r) => r, 'operations');
  document.body.innerHTML = '';
});

async function render(role, released, confirmFn = () => true) {
  const api = { list: vi.fn(async () => ({ connections: [ROW] })), disconnect: vi.fn(async () => ({ disconnected: true })), setAccess: vi.fn() };
  const onboardingApi = { end: vi.fn(async () => ({ ended: true })) };
  const section = renderConnectedAssistantsSection(OP, async () => role, { api, onboardingApi, released, confirmFn });
  document.body.appendChild(section);
  await flush();
  return { section, api, onboardingApi };
}

describe('Connected assistants: the onboarding connection (§3.3)', () => {
  it('at released 64 the row is unchanged (generic label, access switch, connector Disconnect)', async () => {
    const { section, api, onboardingApi } = await render('owner', 64);
    const row = q(section, 'connector-row');
    expect(row.dataset.kind).toBeUndefined();
    expect(row.textContent).toContain('GTHO Onboarding');
    expect(row.textContent).not.toContain('(in this app)');
    expect(q(row, 'connector-access-level')).not.toBeNull();
    q(row, 'connector-disconnect').click();
    await flush();
    expect(api.disconnect).toHaveBeenCalled();
    expect(onboardingApi.end).not.toHaveBeenCalled();
  });

  it('at 65 the owner sees "GTHO Onboarding (in this app)", no access switch, and Disconnect ends the session', async () => {
    const confirmFn = vi.fn(() => true);
    const { section, api, onboardingApi } = await render('owner', 65, confirmFn);
    const row = q(section, 'connector-row');
    expect(row.dataset.kind).toBe('onboarding');
    expect(row.textContent).toContain('GTHO Onboarding (in this app)');
    expect(q(row, 'connector-access-level')).toBeNull();
    expect(q(row, 'connector-change-access')).toBeNull();
    q(row, 'connector-disconnect').click();
    await flush();
    expect(confirmFn).toHaveBeenCalledWith(enLocale.onboarding.guided.endConfirm);
    expect(onboardingApi.end).toHaveBeenCalledWith(OP);
    expect(api.disconnect).not.toHaveBeenCalled();
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it('at 65 a declined confirm ends nothing; an admin gets no Disconnect (End is owner-only)', async () => {
    const declined = await render('owner', 65, () => false);
    q(declined.section, 'connector-disconnect').click();
    await flush();
    expect(declined.onboardingApi.end).not.toHaveBeenCalled();
    const admin = await render('admin', 65);
    expect(q(admin.section, 'connector-row').textContent).toContain('GTHO Onboarding (in this app)');
    expect(q(admin.section, 'connector-disconnect')).toBeNull();
  });
});
