/**
 * @file OI-0301 — Reports → NPK reads the Locations rows (`buildLocationMetricRows`)
 * for the Locations window (device-remembered pick, else the farm season containing
 * today). CALCS_AVAILABLE_TO_ASSISTANT_2026-12-10.md §13, Tim card t2106s8426 Q3.
 *
 * Parity is Reports == Locations computed through the same function on the same
 * store, so these tests follow any later Locations change (e.g. OI-0305's
 * one-window-per-group-per-event-day dedupe) without new expected numbers.
 * Synthetic ids only.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/feed-pools.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/window-helpers.js';
import { _reset, add, update, remove } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import {
  computeLocationMetrics, filterMetricLocations, residualNpkNote, RESIDUAL_NPK_NOTE_NO_PCT,
  defaultMetricWindow,
} from '../../src/features/events/rotation-calendar/location-metrics.js';
import { homeDmiCtxFromStore } from '../../src/features/dashboard/home-dmi.js';
import {
  resetCalendarState, setMetricWindow, readStateFromUrl, getCalendarState,
} from '../../src/features/events/calendar-state.js';
import { renderCalendarGrid } from '../../src/features/events/rotation-calendar/calendar-grid.js';
import { renderReportsScreen, reportsNpkWindow } from '../../src/features/reports/index.js';
import { setReportsTab } from '../../src/features/reports/report-tab-state.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';

beforeAll(() => setLocale('en', enLocale));

const TODAY = '2026-07-15';
const ok = () => ({ valid: true, errors: [] });
const put = (type, rec) => add(type, rec, ok, r => r, type);
const PRICES = { nPricePerKg: 1.5, pPricePerKg: 2.2, kPricePerKg: 0.9 };

const cls = { id: 'ac1', operationId: 'op', species: 'beef_cattle', dmiPct: 2.5, excretionNRate: 0.145, excretionPRate: 0.041, excretionKRate: 0.136 };
const animals = Array.from({ length: 10 }, (_, i) => ({ id: `a${i}`, operationId: 'op', classId: 'ac1', archived: false, status: 'active' }));
const gwFor = (id, eventId, dateJoined, dateLeft) => ({
  id, operationId: 'op', eventId, groupId: 'g1', animalClassId: 'ac1', dateJoined, dateLeft, headCount: 10, avgWeightKg: 453.6,
});

function seed() {
  _reset();
  localStorage.clear();
  resetCalendarState();
  window.history.replaceState(null, '', '#/reports');
  document.body.innerHTML = '';
  put('operations', { id: 'op', name: 'Op', unitSystem: 'imperial' });
  put('farms', { id: 'farm', operationId: 'op', name: 'Farm' });
  // Farm season Mar 1 – Nov 30 (today 2026-07-15 → 2026-03-01 … 2026-11-30).
  put('farmSettings', {
    id: 'fs', farmId: 'farm', operationId: 'op',
    seasonStartMonth: 3, seasonStartDay: 1, seasonEndMonth: 11, seasonEndDay: 30,
  });
  put('npkPriceHistory', { id: 'np1', operationId: 'op', effectiveDate: '2026-01-01', ...PRICES });
  // Unequal acres: Big 6 ha, Small 2 ha (strip 50% of it), Open 3 ha.
  put('locations', { id: 'Big', operationId: 'op', farmId: 'farm', name: 'Big', type: 'land', landUse: 'pasture', areaHectares: 6 });
  put('locations', { id: 'Small', operationId: 'op', farmId: 'farm', name: 'Small', type: 'land', landUse: 'pasture', areaHectares: 2 });
  put('locations', { id: 'Open', operationId: 'op', farmId: 'farm', name: 'Open', type: 'land', landUse: 'pasture', areaHectares: 3 });
  put('groups', { id: 'g1', operationId: 'op', name: 'Cows' });
  put('animalClasses', cls);
  for (const a of animals) {
    put('animals', a);
    put('animalGroupMemberships', { id: `m${a.id}`, operationId: 'op', animalId: a.id, groupId: 'g1', dateJoined: '2025-01-01', dateLeft: null });
    put('animalWeightRecords', { id: `w${a.id}`, operationId: 'op', animalId: a.id, weightKg: 453.6, recordedAt: '2025-01-01' });
  }
  // 1) Closed multi-paddock event, unequal acres + strip area_pct (in season).
  put('events', { id: 'evMulti', operationId: 'op', farmId: 'farm', dateOut: '2026-05-11' });
  put('eventPaddockWindows', { id: 'pwBig', operationId: 'op', eventId: 'evMulti', locationId: 'Big', dateOpened: '2026-05-01', dateClosed: '2026-05-11', areaPct: 100 });
  put('eventPaddockWindows', { id: 'pwSmall', operationId: 'op', eventId: 'evMulti', locationId: 'Small', dateOpened: '2026-05-01', dateClosed: '2026-05-11', areaPct: 50, isStripGraze: true, stripGroupId: 'sg1' });
  put('eventGroupWindows', gwFor('gwMulti', 'evMulti', '2026-05-01', '2026-05-11'));
  // 2) Closed event with leftover hay: one item with N/P/K %, one without (OI-0276 skip).
  put('events', { id: 'evHay', operationId: 'op', farmId: 'farm', dateOut: '2026-06-10' });
  put('eventPaddockWindows', { id: 'pwHay', operationId: 'op', eventId: 'evHay', locationId: 'Big', dateOpened: '2026-06-01', dateClosed: '2026-06-10', areaPct: 100 });
  put('eventGroupWindows', gwFor('gwHay', 'evHay', '2026-06-01', '2026-06-10'));
  put('feedTypes', { id: 'ftKnown', operationId: 'op', name: 'Tested hay', unit: 'bale', dmPct: 80, nPct: 2, pPct: 1, kPct: 3 });
  put('feedTypes', { id: 'ftNoPct', operationId: 'op', name: 'Untested hay', unit: 'bale', dmPct: 85, nPct: null, pPct: null, kPct: null });
  put('eventFeedChecks', { id: 'fcClose', operationId: 'op', eventId: 'evHay', date: '2026-06-10', time: '12:00', isCloseReading: true });
  put('eventFeedCheckItems', { id: 'fciKnown', operationId: 'op', feedCheckId: 'fcClose', locationId: 'Big', feedTypeId: 'ftKnown', batchId: null, remainingQuantity: 2, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80 });
  put('eventFeedCheckItems', { id: 'fciNoPct', operationId: 'op', feedCheckId: 'fcClose', locationId: 'Big', feedTypeId: 'ftNoPct', batchId: null, remainingQuantity: 1, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85 });
  // 3) Open event (no dateOut), in season.
  put('events', { id: 'evOpen', operationId: 'op', farmId: 'farm', dateOut: null });
  put('eventPaddockWindows', { id: 'pwOpen', operationId: 'op', eventId: 'evOpen', locationId: 'Open', dateOpened: '2026-07-05', dateClosed: null, areaPct: 100 });
  put('eventGroupWindows', gwFor('gwOpen', 'evOpen', '2026-07-05', null));
  // 4) Closed event outside the season (last year).
  put('events', { id: 'evOld', operationId: 'op', farmId: 'farm', dateOut: '2025-06-10' });
  put('eventPaddockWindows', { id: 'pwOld', operationId: 'op', eventId: 'evOld', locationId: 'Small', dateOpened: '2025-06-01', dateClosed: '2025-06-10', areaPct: 100 });
  put('eventGroupWindows', gwFor('gwOld', 'evOld', '2025-06-01', '2025-06-10'));
}

/** Locations rows for the Locations window, through the Locations function. */
function locationsRows() {
  const ctx = homeDmiCtxFromStore();
  const def = defaultMetricWindow(TODAY, ctx.farmSettings);
  const st = getCalendarState();
  const windowStart = st.metricStart || def.start;
  const windowEnd = st.metricEnd || def.end;
  const rows = filterMetricLocations(ctx.locations, ctx.farmSettings)
    .map(loc => computeLocationMetrics(loc, { ...ctx, windowStart, windowEnd, today: TODAY }));
  return { rows, windowStart, windowEnd };
}

function renderReportsNpk() {
  setReportsTab('npk');
  const root = document.createElement('div');
  document.body.appendChild(root);
  renderReportsScreen(root);
  return root;
}

const num = (v) => (v === '' || v == null ? null : Number(v));

function expectParity(root, rows) {
  expect(rows.length).toBeGreaterThan(0);
  for (const r of rows) {
    const line = root.querySelector(`[data-testid="reports-npk-line-${r.locationId}"]`);
    expect(line, r.locationId).toBeTruthy();
    for (const [key, field] of [['nKg', 'nKg'], ['pKg', 'pKg'], ['kKg', 'kKg'], ['nPerHa', 'nPerHa'], ['pPerHa', 'pPerHa'], ['kPerHa', 'kPerHa']]) {
      const shown = num(line.dataset[key]);
      if (r[field] == null) expect(shown, `${r.locationId}.${key}`).toBeNull();
      else expect(shown, `${r.locationId}.${key}`).toBeCloseTo(r[field], 9);
    }
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-07-15T12:00:00'));
  vi.stubGlobal('requestAnimationFrame', () => 0);
  seed();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('OI-0301 §13 AC1/AC5 — Reports NPK == Locations NPK, same window', () => {
  it('default window (no pick): every paddock matches Locations, nulls included', () => {
    const { rows } = locationsRows();
    const root = renderReportsNpk();
    expectParity(root, rows);
    // The fixture exercises a real per-paddock figure on every row.
    for (const r of rows) expect(r.nKg).toBeGreaterThan(0);
  });

  it('custom Locations pick: Reports follows it, including before Locations is opened', () => {
    setMetricWindow('2025-01-01', '2025-12-31'); // Locations' own setter (device storage)
    resetCalendarStateInMemoryOnly();
    readStateFromUrl(); // what Locations does on mount
    const { rows, windowStart, windowEnd } = locationsRows();
    expect([windowStart, windowEnd]).toEqual(['2025-01-01', '2025-12-31']);
    // Reports rendered with the in-memory calendar state cleared (Locations not mounted this session).
    resetCalendarStateInMemoryOnly();
    const root = renderReportsNpk();
    expectParity(root, rows);
    expect(num(root.querySelector('[data-testid="reports-npk-line-Small"]').dataset.nKg)).toBeGreaterThan(0);
    expect(num(root.querySelector('[data-testid="reports-npk-line-Big"]').dataset.nKg)).toBe(0);
  });

  it('the rendered Locations grid cells show the same N / P / K numbers as the Reports cards', () => {
    const grid = document.createElement('div');
    document.body.appendChild(grid);
    window.history.replaceState(null, '', '#/events?view=list');
    readStateFromUrl();
    renderCalendarGrid(grid);
    const reports = renderReportsNpk();
    const firstNumber = (txt) => {
      const m = String(txt).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
      return m ? Number(m[0]) : null;
    };
    for (const id of ['Big', 'Small', 'Open']) {
      const rLine = reports.querySelector(`[data-testid="reports-npk-line-${id}"]`);
      const parts = rLine.textContent.replace(/ \(elemental\)$/, '').split(' · ');
      for (const [i, key] of [[0, 'nKg'], [1, 'pKg'], [2, 'kKg']]) {
        const cell = grid.querySelector(`[data-testid="loc-mgmt-metrics"][data-location-id="${id}"] .loc-mgmt__metric[data-key="${key}"] .loc-mgmt__metric-value`);
        expect(cell, `${id}.${key}`).toBeTruthy();
        const locNum = firstNumber(cell.textContent);
        const repNum = firstNumber(parts[i]);
        expect(locNum, `${id}.${key} locations`).not.toBeNull();
        expect(repNum, `${id}.${key} reports`).toBeCloseTo(locNum, 1);
        // Reports also shows the per-area value in parentheses, like Locations.
        expect(parts[i]).toMatch(/\(.*\/(ac|ha)\)/);
      }
    }
  });
});

describe('OI-0301 §13 AC2 — open events, leftover hay (OI-0276), no equal split', () => {
  it('the open event counts on its paddock', () => {
    const root = renderReportsNpk();
    expect(num(root.querySelector('[data-testid="reports-npk-line-Open"]').dataset.nKg)).toBeGreaterThan(0);
  });

  it('a multi-paddock event splits by effective area, not 1 / paddock windows', () => {
    const { rows } = locationsRows();
    const byId = Object.fromEntries(rows.map(r => [r.locationId, r]));
    const root = renderReportsNpk();
    const big = num(root.querySelector('[data-testid="reports-npk-line-Big"]').dataset.nKg);
    const small = num(root.querySelector('[data-testid="reports-npk-line-Small"]').dataset.nKg);
    expect(big).toBeCloseTo(byId.Big.nKg, 9);
    expect(small).toBeCloseTo(byId.Small.nKg, 9);
    // Big 6 ha vs Small 2 ha × 50% = 1 ha → Small gets 1/7 of evMulti, not 1/2.
    expect(small).toBeLessThan(big / 3);
  });

  it('leftover hay with N/P/K % adds; the one without is skipped with the OI-0276 note', () => {
    const root = renderReportsNpk();
    const line = root.querySelector('[data-testid="reports-npk-line-Big"]');
    expect(line.dataset.residualNote).toBe('true');
    expect(line.title).toContain(RESIDUAL_NPK_NOTE_NO_PCT);
    const { rows } = locationsRows();
    const big = rows.find(r => r.locationId === 'Big');
    expect(residualNpkNote(big)).toBe(RESIDUAL_NPK_NOTE_NO_PCT);
    expect(big.residualNpkSkippedNoPct).toBe(1);
  });

  it('the closed-event equal-share loop is gone from Reports', () => {
    const src = readFileSync('src/features/reports/index.js', 'utf8');
    expect(src).not.toMatch(/1 \/ paddockWindows\.length/);
    expect(src).not.toMatch(/events\.filter\(e => e\.dateOut\)/);
    expect(src).toMatch(/buildLocationMetricRows\(/);
  });
});

describe('OI-0301 §13 AC3 — period line, farm season by default, no picker', () => {
  it('no pick → the farm season containing today', () => {
    expect(reportsNpkWindow(TODAY, { seasonStartMonth: 3, seasonStartDay: 1, seasonEndMonth: 11, seasonEndDay: 30 }))
      .toEqual({ start: '2026-03-01', end: '2026-11-30' });
    const root = renderReportsNpk();
    const period = root.querySelector('[data-testid="reports-npk-period"]');
    expect(period.textContent).toBe('Period: Mar 1, 26 – Nov 30, 26');
    // ISO stays available internally on the element.
    expect(period.dataset.windowStart).toBe('2026-03-01');
    expect(period.dataset.windowEnd).toBe('2026-11-30');
    expect(root.querySelector('[data-testid="reports-npk"] input[type="date"]')).toBeNull();
  });

  it('a Locations pick shows as the period', () => {
    setMetricWindow('2026-05-01', '2026-05-31');
    const root = renderReportsNpk();
    expect(root.querySelector('[data-testid="reports-npk-period"]').textContent).toBe('Period: May 1, 26 – May 31, 26');
  });

  it('a malformed stored pick falls back to the season', () => {
    localStorage.setItem('gtho_v2_locations_metric_window', '{"start":"bad"}');
    expect(reportsNpkWindow(TODAY, null)).toEqual({ start: '2026-01-01', end: '2026-12-31' });
  });
});

describe('OI-0301 §13 AC4 — fertilizer value from the corrected kg; soil tests unchanged', () => {
  it('NPK-2 dollar line uses the Locations kg', () => {
    const { rows } = locationsRows();
    const root = renderReportsNpk();
    const npk2 = getCalcByName('NPK-2');
    for (const r of rows) {
      const want = npk2.fn({ nKg: r.nKg, pKg: r.pKg, kKg: r.kKg, ...PRICES });
      expect(root.querySelector(`[data-testid="reports-npk-value-${r.locationId}"]`).textContent)
        .toBe(`Fertilizer Value: $${want.toFixed(2)}`);
    }
  });

  it('soil test cards render as before', () => {
    put('soilTests', { id: 'st1', operationId: 'op', locationId: 'Big', testDate: '2026-04-01', ph: 6.2, organicMatterPct: 3.1, cec: 12 });
    const root = renderReportsNpk();
    const card = root.querySelector('[data-testid="reports-soil-test-Big"]');
    expect(card.textContent).toContain('pH: 6.2');
    expect(card.textContent).toContain('OM: 3.1% · CEC: 12');
  });
});

describe('Design review N3 for PR #706 — unknown NPK → fertilizer value "—", known 0.0 → $0.00', () => {
  it('a paddock whose NPK is unknown shows "—"; a known 0.0 paddock still shows a dollar amount', () => {
    // Unknown: the only deposition on Small is a closed group window with no avg weight (OI-0249).
    remove('locations', 'Open', 'locations');
    remove('events', 'evMulti', 'events');
    remove('events', 'evHay', 'events');
    update('eventGroupWindows', 'gwOld', { avgWeightKg: null }, ok, r => r, 'event_group_windows');
    setMetricWindow('2025-01-01', '2025-12-31'); // Small: evOld only; Big: no events → known 0.0
    const { rows } = locationsRows();
    const byId = Object.fromEntries(rows.map(r => [r.locationId, r]));
    expect(byId.Small.nKg).toBeNull();
    expect(byId.Small.npkKnown).toBe(false);
    expect(byId.Big.nKg).toBe(0);

    const root = renderReportsNpk();
    const value = (id) => root.querySelector(`[data-testid="reports-npk-value-${id}"]`).textContent;
    expect(root.querySelector('[data-testid="reports-npk-line-Small"]').textContent).toMatch(/^N: — /);
    expect(value('Small')).toBe('Fertilizer Value: —');
    expect(value('Big')).toBe('Fertilizer Value: $0.00');
  });
});

describe('OI-0301 Design ruling 2 — empty-state wording', () => {
  it('no pasture / mixed-use locations → the new wording', () => {
    for (const id of ['Big', 'Small', 'Open']) remove('locations', id, 'locations');
    const root = renderReportsNpk();
    const tab = root.querySelector('[data-testid="reports-npk"]');
    expect(tab.textContent).toContain('No pasture or mixed-use locations to report NPK for.');
    expect(tab.textContent).not.toContain('No closed events');
    expect(enLocale.reports.noNpkData).toBe('No pasture or mixed-use locations to report NPK for.');
  });
});

describe('OI-0301 Design ruling 3 — same rows as Locations: 0.0 paddocks and archived pasture', () => {
  it('a paddock with no events in the window still shows a 0.0 card, as on Locations', () => {
    setMetricWindow('2025-01-01', '2025-12-31'); // only Small (evOld) has deposition in 2025
    const { rows } = locationsRows();
    const root = renderReportsNpk();
    expectParity(root, rows);
    const cards = [...root.querySelectorAll('[data-testid^="reports-npk-paddock-"]')].map(c => c.dataset.testid);
    expect(cards.sort()).toEqual(rows.map(r => `reports-npk-paddock-${r.locationId}`).sort());
    for (const id of ['Big', 'Open']) {
      expect(num(root.querySelector(`[data-testid="reports-npk-line-${id}"]`).dataset.nKg)).toBe(0);
      expect(root.querySelector(`[data-testid="reports-npk-line-${id}"]`).textContent).toMatch(/^N: 0\.0 /);
    }
  });

  it('archived pasture follows the farm setting, as on Locations', () => {
    put('locations', { id: 'Arch', operationId: 'op', farmId: 'farm', name: 'Archived pasture', type: 'land', landUse: 'pasture', areaHectares: 1, archived: true });
    // Default (setting absent / true): included, on Locations and Reports alike.
    let { rows } = locationsRows();
    expect(rows.map(r => r.locationId)).toContain('Arch');
    expectParity(renderReportsNpk(), rows);
    // Explicitly off: excluded on both.
    update('farmSettings', 'fs', { includeArchivedLocationsInMetrics: false }, ok, r => r, 'farm_settings');
    ({ rows } = locationsRows());
    expect(rows.map(r => r.locationId)).not.toContain('Arch');
    const root = renderReportsNpk();
    expect(root.querySelector('[data-testid="reports-npk-paddock-Arch"]')).toBeNull();
    expectParity(root, rows);
  });
});

/** Clear the in-memory calendar state but keep device storage (a fresh session). */
function resetCalendarStateInMemoryOnly() {
  const saved = localStorage.getItem('gtho_v2_locations_metric_window');
  resetCalendarState();
  if (saved != null) localStorage.setItem('gtho_v2_locations_metric_window', saved);
}
