/**
 * @file Item #5b — Settings "Farm time zone" block (full list + warning).
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';

const roleState = vi.hoisted(() => ({ role: 'owner' }));
vi.mock('../../src/features/settings/member-management.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getCurrentUserRole: vi.fn(async () => roleState.role) };
});

import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { _reset, add, getOperation, mergeRemote, setOperationTimezone } from '../../src/data/store.js';
import * as store from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSetting from '../../src/entities/farm-setting.js';
import * as UserPrefEntity from '../../src/entities/user-preference.js';
import { renderSettingsScreen } from '../../src/features/settings/index.js';
import {
  farmTimezoneChoices, groupFarmTimezones, farmTimezoneLabel, farmTimezoneMatches, FALLBACK_ZONES,
} from '../../src/features/settings/farm-timezone.js';
import { getDefaultZone, farmZone, deviceZone } from '../../src/calcs/primitives/time.js';
import { metricsStoreVersion } from '../../src/calcs/metrics-memo.js';

beforeAll(() => setLocale('en', en));

const OP = '00000000-0000-4000-8000-0000000000aa';
const FARM = '00000000-0000-4000-8000-0000000000bb';
const WARNING = 'Changing the farm time zone does not change any stored dates or times. Past day counts and what counts as today will be recalculated in the new time zone.';

function seed(timezone) {
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial', ...(timezone === undefined ? {} : { timezone }) }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSetting.create({ id: 'fs-1', farmId: FARM, operationId: OP }),
    FarmSetting.validate, FarmSetting.toSupabaseShape, 'farm_settings');
  add('userPreferences', UserPrefEntity.create({ operationId: OP, userId: '00000000-0000-4000-8000-0000000000ee' }),
    UserPrefEntity.validate, UserPrefEntity.toSupabaseShape, 'user_preferences');
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
async function mount() {
  const c = document.createElement('div');
  document.body.appendChild(c);
  renderSettingsScreen(c);
  await flush();
  await flush();
  return c;
}
const q = (c, id) => c.querySelector(`[data-testid="${id}"]`);
const change = (node, value) => { node.value = value; node.dispatchEvent(new Event('change', { bubbles: true })); };
const input = (node, value) => { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); };

beforeEach(() => {
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '#/settings');
  roleState.role = 'owner';
});
afterEach(() => vi.restoreAllMocks());

describe('farm time zone list', () => {
  it('includes every Intl.supportedValuesOf zone plus UTC, UTC first in its own group', () => {
    const choices = farmTimezoneChoices('America/New_York');
    for (const zone of Intl.supportedValuesOf('timeZone')) expect(choices).toContain(zone);
    expect(choices).toContain('UTC');
    const groups = groupFarmTimezones(choices);
    expect(groups[0]).toEqual({ area: 'UTC', zones: ['UTC'] });
    const listed = groups.flatMap(g => g.zones);
    expect(new Set(listed).size).toBe(listed.length);
  });

  it('keeps a valid stored non-standard zone', () => {
    const choices = farmTimezoneChoices('US/Eastern');
    expect(choices).toContain('US/Eastern');
  });

  it('uses the fallback list when supportedValuesOf is missing', () => {
    const choices = farmTimezoneChoices(null, { supportedValuesOf: null, device: 'America/Denver' });
    for (const zone of FALLBACK_ZONES) expect(choices).toContain(zone);
    expect(choices).toContain('America/Denver');
    expect(choices.length).toBeLessThan(40);
    const missing = farmTimezoneChoices('US/Eastern', { supportedValuesOf: null, device: 'UTC' });
    expect(missing).toContain('US/Eastern');
  });

  it('groups by area prefix, labels replace _ with spaces, values are exact ids', async () => {
    seed('America/New_York');
    const c = await mount();
    const select = q(c, 'settings-farm-timezone-select');
    const groups = [...select.querySelectorAll('optgroup')];
    expect(groups[0].label).toBe('UTC');
    const america = groups.find(g => g.label === 'America');
    expect([...america.querySelectorAll('option')].map(o => o.value)).toContain('America/New_York');
    const ny = select.querySelector('option[value="America/New_York"]');
    expect(ny.textContent).toBe('America/New York');
    expect(farmTimezoneLabel('America/Argentina/Buenos_Aires')).toBe('America/Argentina/Buenos Aires');
    for (const option of select.querySelectorAll('option[value]:not([value=""])')) {
      expect(option.textContent).toBe(option.value.replace(/_/g, ' '));
    }
    expect(select.value).toBe('America/New_York');
  });
});

describe('farm time zone block in the Farm settings card', () => {
  it('sits right after the card title and before the recovery checkbox, with its own Save button', async () => {
    seed('America/New_York');
    const c = await mount();
    const block = q(c, 'settings-farm-timezone');
    const card = block.closest('.settings-card');
    expect(card.children[0].textContent).toBe(en.settings.farmSettings);
    expect(card.children[1]).toBe(block);
    expect(card.children[2].querySelector('[data-testid="settings-farm-recoveryRequired"]')).toBeTruthy();
    expect(q(c, 'settings-farm-timezone-save').textContent).toBe('Save time zone');
    expect(q(c, 'settings-farm-save')).toBeTruthy();
    expect(block.textContent).toContain('Farm time zone');
    const filter = q(c, 'settings-farm-timezone-filter');
    expect(filter.placeholder).toBe('Find a time zone');
    expect(filter.className).toBe('auth-input');
    expect(q(c, 'settings-farm-timezone-select').className).toBe('auth-input');
  });

  it('filter narrows options, hides empty groups, keeps the current selection and never changes it', async () => {
    seed('America/New_York');
    const c = await mount();
    const select = q(c, 'settings-farm-timezone-select');
    input(q(c, 'settings-farm-timezone-filter'), 'chicago');
    expect(select.value).toBe('America/New_York');
    expect(select.querySelector('option[value="America/Chicago"]').hidden).toBe(false);
    expect(select.querySelector('option[value="America/New_York"]').hidden).toBe(false);
    expect(select.querySelector('option[value="Europe/Paris"]').hidden).toBe(true);
    expect([...select.querySelectorAll('optgroup')].find(g => g.label === 'Europe').hidden).toBe(true);
    input(q(c, 'settings-farm-timezone-filter'), 'new york');
    expect(select.querySelector('option[value="America/New_York"]').hidden).toBe(false);
    expect(farmTimezoneMatches('America/New_York', 'NEW_YORK')).toBe(true);
    input(q(c, 'settings-farm-timezone-filter'), '');
    expect(select.querySelector('option[value="Europe/Paris"]').hidden).toBe(false);
    expect(select.value).toBe('America/New_York');
  });

  it('warning shows only when the selection differs from stored, with the exact text', async () => {
    seed('America/New_York');
    const c = await mount();
    const warning = q(c, 'settings-farm-timezone-warning');
    expect(warning.textContent).toBe(WARNING);
    expect(warning.hidden).toBe(true);
    change(q(c, 'settings-farm-timezone-select'), 'America/Chicago');
    expect(warning.hidden).toBe(false);
    change(q(c, 'settings-farm-timezone-select'), 'America/New_York');
    expect(warning.hidden).toBe(true);
  });

  it('a not-set farm shows the device-zone line and preselects nothing', async () => {
    seed(undefined);
    expect(farmZone(getOperation()).known).toBe(false);
    const c = await mount();
    const device = deviceZone();
    expect(q(c, 'settings-farm-timezone-not-set').textContent).toBe(`Not set. Using this device's time zone (${device.replace(/_/g, ' ')}).`);
    const select = q(c, 'settings-farm-timezone-select');
    expect(select.value).toBe('');
    expect(select.querySelector('[data-testid="settings-farm-timezone-choose"]').textContent).toBe('Choose a time zone');
    expect(q(c, 'settings-farm-timezone-warning').hidden).toBe(true);
    q(c, 'settings-farm-timezone-save').click();
    expect(q(c, 'settings-farm-timezone-status').textContent).toBe('Choose a time zone from the list.');
    expect(getOperation().timezone ?? null).toBeNull();
    change(select, 'America/Chicago');
    expect(q(c, 'settings-farm-timezone-warning').hidden).toBe(false);
    q(c, 'settings-farm-timezone-save').click();
    expect(getOperation().timezone).toBe('America/Chicago');
    expect(farmZone(getOperation()).known).toBe(true);
    expect(q(c, 'settings-farm-timezone-not-set')).toBeNull();
    expect(q(c, 'settings-farm-timezone-status').textContent).toBe(en.settings.saved);
    expect(q(c, 'settings-farm-timezone-warning').hidden).toBe(true);
  });

  it('Save calls setOperationTimezone, stores the zone, shows Saved and hides the warning', async () => {
    seed('America/New_York');
    const spy = vi.spyOn(store, 'setOperationTimezone');
    const c = await mount();
    change(q(c, 'settings-farm-timezone-select'), 'America/Chicago');
    q(c, 'settings-farm-timezone-save').click();
    expect(spy).toHaveBeenCalledWith('America/Chicago');
    expect(getOperation().timezone).toBe('America/Chicago');
    expect(q(c, 'settings-farm-timezone-select').value).toBe('America/Chicago');
    expect(q(c, 'settings-farm-timezone-status').textContent).toBe('Settings saved');
    expect(q(c, 'settings-farm-timezone-warning').hidden).toBe(true);
    expect(getDefaultZone()).toBe('America/Chicago');
  });

  it('choosing the same zone as stored saves nothing and shows Saved', async () => {
    seed('America/New_York');
    const spy = vi.spyOn(store, 'setOperationTimezone');
    const c = await mount();
    q(c, 'settings-farm-timezone-save').click();
    expect(spy).not.toHaveBeenCalled();
    expect(q(c, 'settings-farm-timezone-status').textContent).toBe('Settings saved');
  });

  it('a refused save shows the error text and keeps the stored zone', async () => {
    seed('America/New_York');
    vi.spyOn(store, 'setOperationTimezone').mockImplementation(() => { throw new Error('refused by server'); });
    const c = await mount();
    change(q(c, 'settings-farm-timezone-select'), 'America/Chicago');
    q(c, 'settings-farm-timezone-save').click();
    expect(q(c, 'settings-farm-timezone-status').textContent).toBe('refused by server');
    expect(getOperation().timezone).toBe('America/New_York');
  });

  it('the card Save does not save the zone', async () => {
    seed('America/New_York');
    const c = await mount();
    change(q(c, 'settings-farm-timezone-select'), 'America/Chicago');
    q(c, 'settings-farm-save').click();
    expect(getOperation().timezone).toBe('America/New_York');
  });

  for (const role of ['team_member', null]) {
    it(`role ${role}: read-only with the hint, no select or button`, async () => {
      roleState.role = role;
      seed('America/New_York');
      const c = await mount();
      expect(q(c, 'settings-farm-timezone-select')).toBeNull();
      expect(q(c, 'settings-farm-timezone-save')).toBeNull();
      expect(q(c, 'settings-farm-timezone-filter')).toBeNull();
      expect(q(c, 'settings-farm-timezone-current').textContent).toBe('America/New York');
      expect(q(c, 'settings-farm-timezone-readonly').textContent).toBe('Only an owner or admin can change the farm time zone.');
    });
  }

  it('admin gets the editable block', async () => {
    roleState.role = 'admin';
    seed('America/New_York');
    const c = await mount();
    expect(q(c, 'settings-farm-timezone-select')).toBeTruthy();
    expect(q(c, 'settings-farm-timezone-save')).toBeTruthy();
  });

  it('renders read-only before the role resolves', () => {
    seed('America/New_York');
    const c = document.createElement('div');
    document.body.appendChild(c);
    renderSettingsScreen(c);
    expect(q(c, 'settings-farm-timezone-readonly')).toBeTruthy();
    expect(q(c, 'settings-farm-timezone-select')).toBeNull();
  });
});

describe('setOperationTimezone and farm zone sync', () => {
  it('refuses an invalid zone and writes nothing', () => {
    seed('America/New_York');
    expect(() => setOperationTimezone('Mars/Base')).toThrow('Choose a time zone from the list.');
    expect(() => setOperationTimezone('')).toThrow();
    expect(getOperation().timezone).toBe('America/New_York');
  });

  it('after a save the default zone follows and the metric memo version changes', () => {
    seed('America/New_York');
    expect(getDefaultZone()).toBe('America/New_York');
    const before = metricsStoreVersion();
    setOperationTimezone('America/Chicago');
    expect(getDefaultZone()).toBe('America/Chicago');
    expect(metricsStoreVersion()).toBeGreaterThan(before);
  });

  it('a later pull that changes operations.timezone from another device re-syncs', () => {
    seed('America/New_York');
    const remote = { ...getOperation(), timezone: 'Europe/London', updatedAt: '2099-01-01T00:00:00.000Z' };
    mergeRemote('operations', [remote]);
    expect(getOperation().timezone).toBe('Europe/London');
    expect(getDefaultZone()).toBe('Europe/London');
  });

  it('saving a zone on a farm that had none makes farmZone known', () => {
    seed(undefined);
    expect(farmZone(getOperation()).known).toBe(false);
    setOperationTimezone('America/Denver');
    expect(farmZone(getOperation())).toMatchObject({ tz: 'America/Denver', known: true });
    expect(getDefaultZone()).toBe('America/Denver');
  });

  it('queues an operations update', () => {
    seed('America/New_York');
    setOperationTimezone('America/Chicago');
    const queued = JSON.parse(localStorage.getItem('gtho_v2_sync_queue') || '[]');
    expect(JSON.stringify(queued.length ? queued : localStorage)).toContain('America/Chicago');
  });
});
