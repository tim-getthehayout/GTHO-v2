/**
 * @file #437 PR B P2c (#556) — Connected assistants list, Disconnect and the Q-T3 switch on that
 * screen (schema 61 mocked released). Owner/admin only; fake API, synthetic ids.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

vi.mock('../../../src/data/schema-release.js', async (original) => ({ ...await original(), RELEASED_SCHEMA_VERSION: 61, HELD_SCHEMA_VERSIONS: [] }));

const { setLocale } = await import('../../../src/i18n/i18n.js');
const enLocale = (await import('../../../src/i18n/locales/en.json')).default;
const store = await import('../../../src/data/store.js');
const FarmSetting = await import('../../../src/entities/farm-setting.js');
const { renderConnectedAssistantsSection } = await import('../../../src/features/connector/connected-assistants.js');

const OP = '00000000-0000-4000-8000-0000000071aa';
const FARM1 = '00000000-0000-4000-8000-0000000071b1';
const FARM2 = '00000000-0000-4000-8000-0000000071b2';
const C1 = '00000000-0000-4000-8000-0000000071c1';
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

describe('Connected assistants', () => {
  const rows = () => [
    { id: C1, kind: 'farm_assistant', label: 'Farm Assistant', client: 'grok_bot', created_by_name: 'Pat', created_at: '2026-12-01T00:00:00Z', last_used_at: null, revoked_at: null, revoke_reason: null, auth_revoked_at: null, access_level: 'look_only', member_name: 'Tay Team' },
    { id: '00000000-0000-4000-8000-0000000071c2', kind: 'farm_assistant', label: 'Old', client: 'other', created_by_name: 'Pat', created_at: '2026-11-01T00:00:00Z', last_used_at: '2026-11-02T00:00:00Z', revoked_at: '2026-11-03T00:00:00Z', revoke_reason: 'disconnect', auth_revoked_at: null, access_level: 'can_save', member_name: 'Pat' },
  ];

  it('owner/admin see the list with state; Disconnect confirms, calls the function and reloads', async () => {
    seedSettings();
    let list = rows();
    const api = {
      list: vi.fn(async () => ({ connections: list })),
      disconnect: vi.fn(async () => { list = list.map((r) => ({ ...r, revoked_at: 'now', auth_revoked_at: 'now' })); return { disconnected: true }; }),
    };
    const section = renderConnectedAssistantsSection(OP, async () => 'admin', { api, confirmFn: () => true });
    document.body.appendChild(section);
    await flush(); await flush();
    const items = section.querySelectorAll('[data-testid="connector-row"]');
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain('Grok Bot');
    expect(items[0].textContent).toContain(enLocale.connector.accessLookOnly);
    expect(items[0].textContent).toContain('Tay Team');
    expect(items[1].textContent).toContain(enLocale.connector.stateRevoking);
    expect(items[1].querySelector('[data-testid="connector-disconnect"]')).toBeNull();
    expect(items[1].querySelector('[data-testid="connector-change-access"]')).toBeNull();
    expect(section.querySelector('[data-testid="connector-share-member-names"]')).not.toBeNull();
    items[0].querySelector('[data-testid="connector-disconnect"]').click();
    await flush(); await flush(); await flush();
    expect(api.disconnect).toHaveBeenCalledWith(OP, C1);
    expect(api.list).toHaveBeenCalledTimes(2);
    expect(section.querySelectorAll('[data-testid="connector-disconnect"]')).toHaveLength(0);
  });

  it('owner/admin can change the access level after confirming', async () => {
    seedSettings();
    let list = rows();
    const api = {
      list: vi.fn(async () => ({ connections: list })),
      setAccess: vi.fn(async () => { list = list.map((r) => r.id === C1 ? { ...r, access_level: 'can_save' } : r); return { access_level: 'can_save' }; }),
    };
    const section = renderConnectedAssistantsSection(OP, async () => 'owner', { api, confirmFn: () => true });
    document.body.appendChild(section);
    await flush(); await flush();
    const select = section.querySelector('[data-testid="connector-access-level"]');
    select.value = 'can_save';
    section.querySelector('[data-testid="connector-change-access"]').click();
    await flush(); await flush(); await flush();
    expect(api.setAccess).toHaveBeenCalledWith(OP, C1, 'can_save');
    expect(section.querySelector('[data-testid="connector-row-access"]').textContent).toContain(enLocale.connector.accessCanSave);
  });

  it('ordinary members and bots see nothing (the section removes itself, no list call)', async () => {
    for (const role of ['team_member', 'bot', null]) {
      const api = { list: vi.fn() };
      const section = renderConnectedAssistantsSection(OP, async () => role, { api });
      document.body.appendChild(section);
      await flush();
      expect(section.isConnected).toBe(false);
      expect(api.list).not.toHaveBeenCalled();
    }
  });
});

