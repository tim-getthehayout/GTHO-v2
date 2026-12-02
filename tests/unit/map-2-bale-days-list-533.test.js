/** @file #533 Part B — Bale days column, sort, and the List Bale-grazed pill (UX §19.10). */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import { _reset, add, setSyncAdapter } from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as LocationEntity from '../../src/entities/location.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PaddockWindowEntity from '../../src/entities/event-paddock-window.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { resetCalendarState, readStateFromUrl, getCalendarState } from '../../src/features/events/calendar-state.js';
import {
  renderCalendarGrid, metricCols, collapsedSortNote, _resetListBaleFilter,
} from '../../src/features/events/rotation-calendar/calendar-grid.js';
import { formatMetricValue, computeLocationMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { sortMetricRows, nextSortState, FIRST_TAP_ASC, SORT_KEYS } from '../../src/features/events/rotation-calendar/sort-rows.js';

const OP = '00000000-0000-4000-8000-0000000000aa';
const FARM = '00000000-0000-4000-8000-0000000000bb';
const L = {
  bale: '00000000-0000-4000-8000-0000000000c1',
  graze: '00000000-0000-4000-8000-0000000000c2',
  idle: '00000000-0000-4000-8000-0000000000c3',
  crop: '00000000-0000-4000-8000-0000000000c4',
};
const EV = {
  bale: '00000000-0000-4000-8000-0000000000e1',
  graze: '00000000-0000-4000-8000-0000000000e2',
  crop: '00000000-0000-4000-8000-0000000000e3',
};
const tid = (root, id) => root.querySelector(`[data-testid="${id}"]`);
const rowNames = c => [...c.querySelectorAll('[data-testid="loc-mgmt-row"]')]
  .map(r => r.textContent.match(/(Bale pad|Grazed|Idle)/)?.[1]);

beforeAll(() => setLocale('en', enLocale));

function addLoc(id, name, extra) {
  add('locations', LocationEntity.create({ id, operationId: OP, farmId: FARM, name, areaHectares: 4, ...extra }),
    LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
}
function addWindow(id, eventId, locationId, dateOpened, dateClosed, noPasture) {
  add('eventPaddockWindows', PaddockWindowEntity.create({
    id, operationId: OP, eventId, locationId, dateOpened, dateClosed, areaPct: 100, noPasture,
  }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
}

function seed() {
  _reset();
  localStorage.clear();
  setSyncAdapter(null);
  resetCalendarState();
  _resetListBaleFilter();
  document.body.innerHTML = '';
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Home' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  addLoc(L.bale, 'Bale pad', { type: 'land', landUse: 'pasture' });
  addLoc(L.graze, 'Grazed', { type: 'land', landUse: 'mixed_use' });
  addLoc(L.idle, 'Idle', { type: 'land', landUse: 'pasture' });
  addLoc(L.crop, 'Corn', { type: 'land', landUse: 'crop' });
  for (const key of ['bale', 'graze', 'crop']) {
    add('events', EventEntity.create({ id: EV[key], operationId: OP, farmId: FARM, dateIn: '2026-10-01', dateOut: '2026-10-11' }),
      EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  }
  addWindow('00000000-0000-4000-8000-0000000000f1', EV.bale, L.bale, '2026-10-01', '2026-10-11', true);
  addWindow('00000000-0000-4000-8000-0000000000f2', EV.graze, L.graze, '2026-10-01', '2026-10-11', false);
  // A crop field with a flagged window: ineligible, so it never counts as bale-grazed.
  addWindow('00000000-0000-4000-8000-0000000000f3', EV.crop, L.crop, '2026-10-01', '2026-10-11', true);
}

function renderList(extra = '', win = 'metricStart=2026-10-01&metricEnd=2027-09-30') {
  window.history.replaceState(null, '', `#/events?view=list&${win}${extra}`);
  readStateFromUrl();
  const c = document.createElement('div');
  document.body.appendChild(c);
  renderCalendarGrid(c);
  tid(c, 'loc-mgmt-list-filter-all')?.click(); // the type pill is module-level session memory
  return c;
}
const rowFor = (c, id) => c.querySelector(`[data-testid="loc-mgmt-row"][data-location-id="${id}"]`);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-24T12:00:00'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('#533 Bale days column + sort', () => {
  it('is the last metric after Score with the §19.10 hover title', () => {
    const cols = metricCols('imperial');
    expect(cols.map(c => c.key).slice(-2)).toEqual(['avgScore', 'baleDays']);
    const col = cols.at(-1);
    expect(col.label).toBe('Bale days');
    expect(col.title).toBe('Days with 100% stored feed (bale grazing) in this window');
  });

  it('sorts high first on the first tap (not asc-first), unknown last in both directions', () => {
    expect(SORT_KEYS).toContain('baleDays');
    expect(FIRST_TAP_ASC).not.toContain('baleDays');
    expect(nextSortState({ key: 'name', dir: 'asc' }, 'baleDays')).toEqual({ key: 'baleDays', dir: 'desc' });
    const rows = [
      { locationName: 'A', baleDays: 3 }, { locationName: 'B', baleDays: 10 },
      { locationName: 'C', baleDays: 0 }, { locationName: 'D', baleDays: null },
    ];
    expect(sortMetricRows(rows, { key: 'baleDays', dir: 'desc' }).map(r => r.locationName)).toEqual(['B', 'A', 'C', 'D']);
    expect(sortMetricRows(rows, { key: 'baleDays', dir: 'asc' }).map(r => r.locationName)).toEqual(['C', 'A', 'B', 'D']);
    expect(collapsedSortNote({ key: 'baleDays', dir: 'desc' }, 'imperial')).toBe('Sorted by Bale days, high first');
  });

  it('is valid in the URL as sortKey=baleDays', () => {
    seed();
    renderList('&sortKey=baleDays&sortDir=desc');
    expect(getCalendarState().sortKey).toBe('baleDays');
    expect(getCalendarState().sortDir).toBe('desc');
  });

  it('shows the whole-day count (0 when none) on the List row', () => {
    seed();
    const c = renderList();
    expect(tid(rowFor(c, L.bale), 'loc-mgmt-metrics').textContent).toMatch(/Bale days\D*10/);
    expect(tid(rowFor(c, L.idle), 'loc-mgmt-metrics').textContent).toMatch(/Bale days\D*0(?!\d)/);
  });
});

describe('#533 List Bale-grazed pill', () => {
  it('sits after the type pills, off by default, aria-pressed toggles', () => {
    seed();
    const c = renderList();
    const pills = [...tid(c, 'loc-mgmt-list-filters').querySelectorAll('button')];
    expect(pills.at(-1).dataset.testid).toBe('loc-mgmt-list-filter-bale');
    expect(pills.at(-1).textContent).toBe('Bale-grazed');
    expect(pills.at(-1).getAttribute('aria-pressed')).toBe('false');
  });

  it('on = only rows with baleDays > 0 (legacy crop cards drop); off restores them', () => {
    seed();
    const c = renderList();
    expect(rowNames(c).sort()).toEqual(['Bale pad', 'Grazed', 'Idle']);
    expect(tid(c, 'loc-mgmt-legacy-cards')).toBeTruthy();
    tid(c, 'loc-mgmt-list-filter-bale').click();
    expect(rowNames(c)).toEqual(['Bale pad']);
    expect(tid(c, 'loc-mgmt-legacy-cards')).toBeNull();
    expect(tid(c, 'loc-mgmt-list-filter-bale').getAttribute('aria-pressed')).toBe('true');
    tid(c, 'loc-mgmt-list-filter-bale').click();
    expect(rowNames(c).sort()).toEqual(['Bale pad', 'Grazed', 'Idle']);
    expect(tid(c, 'loc-mgmt-legacy-cards')).toBeTruthy();
  });

  it('is an AND with the Pasture type pill and the search box; the Period totals strip ignores it', () => {
    seed();
    const c = renderList();
    const before = tid(c, 'loc-mgmt-period-totals').textContent;
    tid(c, 'loc-mgmt-list-filter-bale').click();
    expect(tid(c, 'loc-mgmt-period-totals').textContent).toBe(before);
    tid(c, 'loc-mgmt-list-filter-pasture').click();
    expect(rowNames(c)).toEqual(['Bale pad']);
    tid(c, 'loc-mgmt-list-filter-mixed_use').click();
    expect(rowNames(c)).toEqual([]);
    expect(tid(c, 'loc-mgmt-list-empty').textContent).toBe('No bale-grazed locations in this window.');
  });

  it('with a Crop / Confinement / Storage pill active the existing empty state shows', () => {
    seed();
    const c = renderList();
    tid(c, 'loc-mgmt-list-filter-bale').click();
    tid(c, 'loc-mgmt-list-filter-crop').click();
    expect(tid(c, 'loc-mgmt-list-empty').textContent).toBe('No locations match this filter');
  });

  it('with no bale-grazed location in the window, the pill shows the Bale-grazed empty message', () => {
    seed();
    const c = renderList('', 'metricStart=2025-01-01&metricEnd=2025-12-31');
    tid(c, 'loc-mgmt-list-filter-bale').click();
    expect(tid(c, 'loc-mgmt-list-empty').textContent).toBe('No bale-grazed locations in this window.');
  });
});

describe('#533 ineligible locations (crop, confinement, storage, archived) in the List', () => {
  it('have baleDays null, shown as an em dash (never 0)', () => {
    expect(formatMetricValue(null, { digits: 0 })).toBe('—');
    expect(formatMetricValue(0, { digits: 0 })).toBe('0');
    const ctx = { windowStart: '2026-10-01', windowEnd: '2027-09-30', today: '2026-11-24', paddockWindows: [], events: [], groupWindows: [] };
    for (const over of [{ landUse: 'crop' }, { landUse: 'confinement' }, { type: 'storage' }, { archived: true }]) {
      const m = computeLocationMetrics({ id: 'x', name: 'x', type: 'land', landUse: 'pasture', ...over }, ctx);
      expect(m.baleDays).toBeNull();
      expect(formatMetricValue(m.baleDays, { digits: 0 })).toBe('—');
    }
    const eligible = computeLocationMetrics({ id: 'x', name: 'x', type: 'land', landUse: 'pasture' }, ctx);
    expect(eligible.baleDays).toBe(0);
  });

  it('sort after every eligible row in BOTH directions (unknown last)', () => {
    const rows = [
      { locationName: 'Corn', baleDays: null }, { locationName: 'A', baleDays: 0 },
      { locationName: 'B', baleDays: 7 }, { locationName: 'Barn', baleDays: null },
    ];
    for (const dir of ['asc', 'desc']) {
      const names = sortMetricRows(rows, { key: 'baleDays', dir }).map(r => r.locationName);
      expect(names.slice(0, 2).sort()).toEqual(['A', 'B']);
      expect(names.slice(2).sort()).toEqual(['Barn', 'Corn']);
    }
  });

  it('in the List the crop field is a card after all rows whichever way Bale days is sorted', () => {
    for (const dir of ['desc', 'asc']) {
      seed();
      const c = renderList(`&sortKey=baleDays&sortDir=${dir}`);
      expect(rowNames(c)[dir === 'desc' ? 0 : 2]).toBe('Bale pad');
      const lastRow = [...c.querySelectorAll('[data-testid="loc-mgmt-row"]')].pop();
      const cards = tid(c, 'loc-mgmt-legacy-cards');
      expect(cards.textContent).toContain('Corn');
      expect(lastRow.compareDocumentPosition(cards) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('the Bale-grazed pill excludes a crop field even with a flagged window on it', () => {
    seed();
    const c = renderList();
    tid(c, 'loc-mgmt-list-filter-bale').click();
    expect(rowNames(c)).toEqual(['Bale pad']);
    expect(c.textContent).not.toContain('Corn');
  });
});


describe('#533 Part D loc-mgmt-bale-summary', () => {
  it('shows only when the Bale-grazed pill is on, after the Period totals strip and before the list surface', () => {
    seed();
    const c = renderList();
    expect(tid(c, 'loc-mgmt-bale-summary')).toBeNull();
    tid(c, 'loc-mgmt-list-filter-bale').click();
    const summary = tid(c, 'loc-mgmt-bale-summary');
    const totals = tid(c, 'loc-mgmt-period-totals');
    const surface = tid(c, 'calendar-grid');
    expect(summary).toBeTruthy();
    expect(totals).toBeTruthy();
    expect(surface).toBeTruthy();
    expect(totals.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(summary.compareDocumentPosition(surface) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    tid(c, 'loc-mgmt-list-filter-bale').click();
    expect(tid(c, 'loc-mgmt-bale-summary')).toBeNull();
  });
});
