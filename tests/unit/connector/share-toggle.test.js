/**
 * @file #437 PR B §6 Q-T3 — the "share member names" switch with schema 61 mocked released:
 * owner/admin only, one write path for every farm of the operation, off by default.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

vi.mock('../../../src/data/schema-release.js', async (original) => ({ ...await original(), RELEASED_SCHEMA_VERSION: 61, HELD_SCHEMA_VERSIONS: [] }));

const { setLocale } = await import('../../../src/i18n/i18n.js');
const enLocale = (await import('../../../src/i18n/locales/en.json')).default;
const store = await import('../../../src/data/store.js');
const FarmSetting = await import('../../../src/entities/farm-setting.js');
const { renderShareMemberNamesToggle } = await import('../../../src/features/connector/share-toggle.js');
const { setShareMemberNames, getShareMemberNames } = await import('../../../src/features/connector/client/share-member-names.js');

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

describe('Q-T3 switch (schema 61 released in this file)', () => {
  it('owner/admin get a working switch; one write path sets every farm of the operation; off by default', () => {
    seedSettings();
    expect(getShareMemberNames()).toBe(false);
    const toggle = renderShareMemberNamesToggle('owner');
    document.body.appendChild(toggle);
    expect(toggle.textContent).toContain('Share member names and ids with connected assistants');
    const box = toggle.querySelector('input');
    expect(box.checked).toBe(false);
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    expect(store.getAll('farmSettings').map((fs) => fs.connectorShareMemberNames)).toEqual([true, true]);
    expect(getShareMemberNames()).toBe(true);
    // Sent to the server once released.
    expect(FarmSetting.toSupabaseShape(store.getAll('farmSettings')[0]).connector_share_member_names).toBe(true);
    setShareMemberNames(false, 'admin');
    expect(getShareMemberNames()).toBe(false);
  });

  it('fail-closed: two farms, one row on and one off, counts as off; no rows is off', () => {
    // Design ruling 2026-12-04: the switch is on only when every farm_settings row of the
    // operation is on (begin_call fails closed the same way). An operation with no rows stays off.
    expect(getShareMemberNames()).toBe(false);
    seedSettings();
    const [first, second] = store.getAll('farmSettings');
    store.update('farmSettings', first.id, { connectorShareMemberNames: true }, FarmSetting.validate, FarmSetting.toSupabaseShape, 'farm_settings');
    expect(getShareMemberNames()).toBe(false);
    store.update('farmSettings', second.id, { connectorShareMemberNames: true }, FarmSetting.validate, FarmSetting.toSupabaseShape, 'farm_settings');
    expect(getShareMemberNames()).toBe(true);
  });

  it('team members and bots get no control and cannot write through the path', () => {
    seedSettings();
    expect(renderShareMemberNamesToggle('team_member')).toBeNull();
    expect(renderShareMemberNamesToggle('bot')).toBeNull();
    expect(() => setShareMemberNames(true, 'team_member')).toThrow();
    expect(getShareMemberNames()).toBe(false);
  });
});
