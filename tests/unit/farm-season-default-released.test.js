/**
 * @file #402 — farm season default at the real compiled ceiling 49 (049
 * applied and released): the Rotation calendar "Farm default…" editor and
 * the Farm Settings fields round-trip month-days through the normal store
 * path; date-field edits never write the farm default; Season default resets
 * to it.
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/feed-pools.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/window-helpers.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS } from '../../src/data/schema-release.js';
import { CURRENT_SCHEMA_VERSION } from '../../src/data/backup-import.js';
import { _reset, add, getAll } from '../../src/data/store.js';
import * as store from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSetting from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as UserPrefEntity from '../../src/entities/user-preference.js';
import { areFarmSeasonSettingsReleased } from '../../src/features/settings/farm-season-settings.js';
import { renderCalendarGrid, _resetFarmSeasonEditor } from '../../src/features/events/rotation-calendar/calendar-grid.js';
import { resetCalendarState, setView, getCalendarState } from '../../src/features/events/calendar-state.js';
import { renderSettingsScreen } from '../../src/features/settings/index.js';
import { getLocalTodayStr } from '../../src/utils/date-utils.js';
import { periodContaining } from '../../src/calcs/budget-period.js';

beforeAll(() => setLocale('en', en));

const OP = '00000000-0000-4000-8000-0000000000aa';
const FARM = '00000000-0000-4000-8000-0000000000bb';
const TODAY = getLocalTodayStr();
const YEAR = TODAY.slice(0, 4);

function seed(fsData = {}) {
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSetting.create({ id: 'fs-1', farmId: FARM, operationId: OP, ...fsData }),
    FarmSetting.validate, FarmSetting.toSupabaseShape, 'farm_settings');
  add('userPreferences', UserPrefEntity.create({ operationId: OP, userId: '00000000-0000-4000-8000-0000000000ee' }),
    UserPrefEntity.validate, UserPrefEntity.toSupabaseShape, 'user_preferences');
  add('locations', LocationEntity.create({
    id: '00000000-0000-4000-8000-0000000000c1', operationId: OP, farmId: FARM, name: 'J2', type: 'land', landUse: 'pasture', areaHectares: 4,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
}

function mount() {
  const c = document.createElement('div');
  document.body.appendChild(c);
  renderCalendarGrid(c);
  return c;
}
const q = (c, id) => c.querySelector(`[data-testid="${id}"]`);
const setVal = (input, v) => {
  input.value = String(v);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
};
const farmSettings = () => getAll('farmSettings')[0];
const window_ = c => [q(c, 'metric-window-start').value, q(c, 'metric-window-end').value];

beforeEach(() => {
  _reset();
  localStorage.clear();
  resetCalendarState();
  _resetFarmSeasonEditor();
  window.history.replaceState(null, '', '#/events');
  document.body.innerHTML = '';
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('#402 released at schema 49', () => {
  it('editors are released at the real ceiling 49', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(72);
    expect(CURRENT_SCHEMA_VERSION).toBe(72);
    expect(HELD_SCHEMA_VERSIONS).toEqual([73, 74]);
    expect(STAGED_COLUMNS[49]).toEqual({
      farm_settings: ['season_start_month', 'season_start_day', 'season_end_month', 'season_end_day'],
    });
    expect(areFarmSeasonSettingsReleased()).toBe(true);
    expect(areFarmSeasonSettingsReleased(48)).toBe(false);
    expect(areFarmSeasonSettingsReleased(49)).toBe(true);
  });

  it('unset columns still open on Jan 1 – Dec 31; the editor is prefilled from the saved farm default', () => {
    seed();
    const c = mount();
    expect(window_(c)).toEqual([`${YEAR}-01-01`, `${YEAR}-12-31`]);
    q(c, 'metric-window-farm-default').click();
    expect(q(c, 'farm-season-start-month').value).toBe('1');
    expect(q(c, 'farm-season-start-day').value).toBe('1');
    expect(q(c, 'farm-season-end-month').value).toBe('12');
    expect(q(c, 'farm-season-end-day').value).toBe('31');
    expect(q(c, 'farm-season-label').textContent).toBe(`This farm's year: Jan 1 – Dec 31 (${YEAR})`);
  });

  it('saving round-trips the month-days through the store (and the Supabase shape), then shows the note', () => {
    seed();
    const spy = vi.spyOn(store, 'update');
    const c = mount();
    q(c, 'metric-window-farm-default').click();
    setVal(q(c, 'farm-season-start-month'), 10);
    setVal(q(c, 'farm-season-start-day'), 1);
    setVal(q(c, 'farm-season-end-month'), 9);
    setVal(q(c, 'farm-season-end-day'), 30);
    expect(spy).not.toHaveBeenCalled(); // nothing written until Save
    const want = periodContaining(TODAY, { startMonth: 10, startDay: 1, endMonth: 9, endDay: 30 });
    expect(q(c, 'farm-season-label').textContent).toContain(want.start.slice(0, 4));
    expect(q(c, 'farm-season-label').textContent).toContain(want.end.slice(0, 4));
    q(c, 'farm-season-save').click();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toBe('farmSettings');
    expect(farmSettings()).toMatchObject({ seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 9, seasonEndDay: 30 });
    const sb = FarmSetting.toSupabaseShape(farmSettings());
    expect(sb).toMatchObject({ season_start_month: 10, season_start_day: 1, season_end_month: 9, season_end_day: 30 });
    expect(FarmSetting.fromSupabaseShape(sb)).toMatchObject({ seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 9, seasonEndDay: 30 });
    // editor closes, note shows, and a device without a custom range follows the new default
    expect(q(c, 'farm-season-editor')).toBeNull();
    expect(q(c, 'farm-season-saved').textContent).toBe('Farm year saved');
    expect(window_(c)).toEqual([want.start, want.end]);
    expect(localStorage.getItem('gtho_v2_locations_metric_window')).toBeNull();
  });

  it('date-field edits never write farm settings (device-only custom range)', () => {
    seed({ seasonStartMonth: 3, seasonStartDay: 1, seasonEndMonth: 11, seasonEndDay: 30 });
    const spy = vi.spyOn(store, 'update');
    const c = mount();
    setVal(q(c, 'metric-window-start'), `${YEAR}-02-01`);
    setVal(q(c, 'metric-window-end'), `${YEAR}-06-30`);
    expect(spy).not.toHaveBeenCalled();
    expect(farmSettings()).toMatchObject({ seasonStartMonth: 3, seasonStartDay: 1, seasonEndMonth: 11, seasonEndDay: 30 });
    expect(JSON.parse(localStorage.getItem('gtho_v2_locations_metric_window'))).toEqual({ start: `${YEAR}-02-01`, end: `${YEAR}-06-30` });
  });

  it('a device with a custom range keeps it after a farm save; Season default resets to the farm value', () => {
    seed({ seasonStartMonth: 3, seasonStartDay: 1, seasonEndMonth: 11, seasonEndDay: 30 });
    const c = mount();
    setVal(q(c, 'metric-window-start'), `${YEAR}-02-01`);
    expect(window_(c)[0]).toBe(`${YEAR}-02-01`);
    q(c, 'metric-window-farm-default').click();
    setVal(q(c, 'farm-season-start-month'), 4);
    q(c, 'farm-season-save').click();
    expect(farmSettings().seasonStartMonth).toBe(4);
    expect(window_(c)[0]).toBe(`${YEAR}-02-01`); // custom range kept
    q(c, 'metric-window-reset').click();
    const want = periodContaining(TODAY, { startMonth: 4, startDay: 1, endMonth: 11, endDay: 30 });
    expect(window_(c)).toEqual([want.start, want.end]);
    expect(getCalendarState().metricStart).toBeNull();
    expect(localStorage.getItem('gtho_v2_locations_metric_window')).toBeNull();
  });

  it('Cancel and invalid input write nothing (inline error)', () => {
    seed();
    const spy = vi.spyOn(store, 'update');
    const c = mount();
    q(c, 'metric-window-farm-default').click();
    setVal(q(c, 'farm-season-end-month'), 1);
    setVal(q(c, 'farm-season-end-day'), 1); // same day as start → invalid
    expect(q(c, 'farm-season-error').textContent).toMatch(/1 to 366 days/);
    q(c, 'farm-season-save').click();
    expect(spy).not.toHaveBeenCalled();
    setVal(q(c, 'farm-season-end-month'), 4);
    setVal(q(c, 'farm-season-end-day'), 31);
    expect(q(c, 'farm-season-error').textContent).toMatch(/not a real date/);
    q(c, 'farm-season-cancel').click();
    expect(q(c, 'farm-season-editor')).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    expect(farmSettings().seasonEndMonth).toBeNull();
  });

  it('List view uses the same farm default and editor', () => {
    seed({ seasonStartMonth: 3, seasonStartDay: 1, seasonEndMonth: 2, seasonEndDay: 28 });
    setView('list');
    const c = mount();
    const want = periodContaining(TODAY, { startMonth: 3, startDay: 1, endMonth: 2, endDay: 28 });
    expect(window_(c)).toEqual([want.start, want.end]);
    expect(q(c, 'metric-window-farm-default')).toBeTruthy();
  });

  it('Farm Settings shows the same month-day fields and saves them on the card Save', () => {
    seed({ seasonStartMonth: 3, seasonStartDay: 1, seasonEndMonth: 11, seasonEndDay: 30 });
    const c = document.createElement('div');
    document.body.appendChild(c);
    renderSettingsScreen(c);
    expect(q(c, 'settings-farm-seasonStartMonth').value).toBe('3');
    expect(q(c, 'settings-farm-seasonEndDay').value).toBe('30');
    setVal(q(c, 'settings-farm-seasonStartMonth'), 1);
    setVal(q(c, 'settings-farm-seasonEndMonth'), 12);
    setVal(q(c, 'settings-farm-seasonEndDay'), 31);
    expect(q(c, 'settings-farm-season-label').textContent).toBe(`This farm's year: Jan 1 – Dec 31 (${YEAR})`);
    q(c, 'settings-farm-save').click();
    expect(farmSettings()).toMatchObject({ seasonStartMonth: 1, seasonStartDay: 1, seasonEndMonth: 12, seasonEndDay: 31 });
  });

  it('Farm Settings rejects an invalid season and writes nothing', () => {
    seed({ seasonStartMonth: 3, seasonStartDay: 1, seasonEndMonth: 11, seasonEndDay: 30 });
    const c = document.createElement('div');
    document.body.appendChild(c);
    renderSettingsScreen(c);
    const spy = vi.spyOn(store, 'update');
    setVal(q(c, 'settings-farm-seasonEndMonth'), 2);
    setVal(q(c, 'settings-farm-seasonEndDay'), 31);
    q(c, 'settings-farm-save').click();
    expect(spy).not.toHaveBeenCalled();
    expect(q(c, 'settings-farm-status').textContent).toMatch(/not a real date/);
  });
});


describe('farm year wording: exact text', () => {
  const skill02 = readFileSync('bots/templates/gtho-onboarding/skills/02-settings-sections.md', 'utf8');
  const skill01 = readFileSync('bots/templates/gtho-onboarding/skills/01-guided-setup-arc.md', 'utf8');
  it('skill 02 says the setting does not say when the animals graze', () => {
    expect(skill02).toContain('It sets default dates in reports and calendar views; it does not say when the animals graze.');
  });
  it("skill 02 asks Tim's farm-year question", () => {
    expect(skill02).toContain("Ask with: \"What is your annual cycle that you like to use for tracking activity on the farm, like grazing, bale grazing, fertilization, etc.? This is used to set default dates in reports and calendar views, and can be changed at any time in the future.\"");
  });
  it('skill 01 has the Farm year row', () => {
    expect(skill01.split('\n')).toContain('| `season` | Farm year |');
  });
  it('en.json farm year labels', () => {
    expect(en.onboarding.guided.section.season).toBe('Farm year');
    expect(en.onboarding.guided.column.seasonStartMonth).toBe('Farm year start month');
    expect(en.settings.seasonStart).toBe('Farm year start');
    expect(en.locations.farmYearDefault).toBe('Farm year default');
  });
});
