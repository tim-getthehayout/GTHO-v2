import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  hayHarvestedSeason,
  stepHayHarvestedSeason,
  computeHayHarvestedByField,
} from '../../src/calcs/hay-harvested.js';
import { _reset, mergeRemote } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { renderHayHarvestedTab, resetHayHarvestedTabState } from '../../src/features/reports/hay-harvested-report.js';
import { mountReportPeriod } from '../../src/features/reports/report-period.js';

const APR = { seasonStartMonth: 4, seasonStartDay: 15, seasonEndMonth: 11, seasonEndDay: 15 };
const WRAP = { seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 4, seasonEndDay: 30 };
const LEAP = { seasonStartMonth: 2, seasonStartDay: 29, seasonEndMonth: 11, seasonEndDay: 15 };
const MAR = { seasonStartMonth: 3, seasonStartDay: 1, seasonEndMonth: 2, seasonEndDay: 28 };
const OVERLAP = { seasonStartMonth: 2, seasonStartDay: 29, seasonEndMonth: 2, seasonEndDay: 28 };
const CONTIG = { seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 9, seasonEndDay: 30 };
const CAL = { seasonStartMonth: 1, seasonStartDay: 1, seasonEndMonth: 12, seasonEndDay: 31 };

beforeEach(() => setLocale('en', enLocale));

describe('season stepping', () => {
  it('moves Next forward on a gap season and round-trips with Previous', () => {
    const s2024 = { start: '2024-04-15', end: '2024-11-15' };
    const s2025 = stepHayHarvestedSeason(s2024, 1, APR);
    expect(s2025).toEqual({ start: '2025-04-15', end: '2025-11-15' });
    const s2026 = stepHayHarvestedSeason(s2025, 1, APR);
    expect(s2026).toEqual({ start: '2026-04-15', end: '2026-11-15' });
    expect(stepHayHarvestedSeason(s2026, -1, APR)).toEqual(s2025);
    expect(stepHayHarvestedSeason(s2025, -1, APR)).toEqual(s2024);
    expect(stepHayHarvestedSeason(stepHayHarvestedSeason(s2025, -1, APR), 1, APR)).toEqual(s2025);
    expect(stepHayHarvestedSeason(stepHayHarvestedSeason(s2025, 1, APR), -1, APR)).toEqual(s2025);
    for (const day of ['2026-11-16', '2026-12-30', '2027-04-14']) {
      expect(hayHarvestedSeason(day, APR)).toEqual({ start: '2026-04-15', end: '2026-11-15' });
    }
    expect(hayHarvestedSeason('2027-04-15', APR)).toEqual({ start: '2027-04-15', end: '2027-11-15' });
  });

  it('moves Next forward on a wrapped season', () => {
    expect(stepHayHarvestedSeason({ start: '2024-10-01', end: '2025-04-30' }, 1, WRAP))
      .toEqual({ start: '2025-10-01', end: '2026-04-30' });
    expect(hayHarvestedSeason('2026-08-01', WRAP)).toEqual({ start: '2025-10-01', end: '2026-04-30' });
  });

  it('uses the configured Feb 29 start in the next year', () => {
    const s2027 = { start: '2027-02-28', end: '2027-11-15' };
    const s2028 = stepHayHarvestedSeason(s2027, 1, LEAP);
    expect(s2028).toEqual({ start: '2028-02-29', end: '2028-11-15' });
    const s2029 = stepHayHarvestedSeason(s2028, 1, LEAP);
    expect(s2029).toEqual({ start: '2029-02-28', end: '2029-11-15' });
    expect(stepHayHarvestedSeason(s2029, -1, LEAP)).toEqual(s2028);
    expect(stepHayHarvestedSeason(s2028, -1, LEAP)).toEqual(s2027);
  });

  it('counts Feb 29 gap harvests before the next leap-year start', () => {
    const dates = ['2027-11-15', '2027-11-16', '2028-02-27', '2028-02-28', '2028-02-29'];
    const harvestEvents = dates.map((date, i) => ({ id: 'e' + i, date }));
    const harvestEventFields = dates.map((_, i) => ({
      id: 'r' + i, harvestEventId: 'e' + i, locationId: 'L1', feedTypeId: 'ft', batchId: 'b', quantity: 1, unit: 'bale',
    }));
    const fx = {
      locations: [{ id: 'L1', name: 'North', areaHectares: 2 }],
      feedTypes: [{ id: 'ft', name: 'Hay', unit: 'bale', dmPct: 85 }],
      batches: [{ id: 'b', feedTypeId: 'ft', unit: 'bale', weightPerUnitKg: 400, dmPct: 85 }],
      harvestEvents,
      harvestEventFields,
      farmSettings: LEAP,
      today: '2027-06-01',
    };
    const viewed = computeHayHarvestedByField({ ...fx, on: '2027-06-01' });
    expect(viewed.season).toEqual({ start: '2027-02-28', end: '2027-11-15', inProgress: true });
    expect(viewed.outsideSeasonRows).toBe(3);
    expect(viewed.unknown).toContain('harvest_outside_season');
    const lines = viewed.fields.flatMap(f => f.cuttings.flatMap(c => c.lines.map(l => l.date)));
    expect(lines).toContain('2027-11-15');
    const next = computeHayHarvestedByField({ ...fx, today: '2028-06-01', on: '2028-06-01' });
    expect(next.season.start).toBe('2028-02-29');
    expect(next.outsideSeasonRows).toBe(0);
    expect(next.fields.flatMap(f => f.cuttings.flatMap(c => c.lines.map(l => l.date)))).toContain('2028-02-29');
  });

  it('steps Mar 1 to Feb 28 and keeps the Feb 29 to Feb 28 overlap step', () => {
    expect(stepHayHarvestedSeason({ start: '2023-03-01', end: '2024-02-28' }, 1, MAR).start).toBe('2024-03-01');
    expect(stepHayHarvestedSeason({ start: '2024-02-29', end: '2025-02-28' }, 1, OVERLAP))
      .toEqual({ start: '2025-02-28', end: '2026-02-28' });
  });

  it('keeps calendar-year and contiguous seasons unchanged', () => {
    for (const settings of [null, CAL]) {
      const y2025 = stepHayHarvestedSeason({ start: '2024-01-01', end: '2024-12-31' }, 1, settings);
      expect(y2025).toEqual({ start: '2025-01-01', end: '2025-12-31' });
      expect(stepHayHarvestedSeason(y2025, 1, settings)).toEqual({ start: '2026-01-01', end: '2026-12-31' });
      expect(stepHayHarvestedSeason(y2025, -1, settings)).toEqual({ start: '2024-01-01', end: '2024-12-31' });
    }
    const next = stepHayHarvestedSeason({ start: '2025-10-01', end: '2026-09-30' }, 1, CONTIG);
    expect(next).toEqual({ start: '2026-10-01', end: '2027-09-30' });
    expect(stepHayHarvestedSeason(next, -1, CONTIG)).toEqual({ start: '2025-10-01', end: '2026-09-30' });
  });
});

function seedHay({ settings, today, events, fields }) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(today));
  resetHayHarvestedTabState();
  _reset();
  document.body.innerHTML = '';
  mergeRemote('operations', [{ id: 'op', name: 'Farm', timezone: 'America/New_York', unitSystem: 'imperial' }]);
  mergeRemote('locations', [
    { id: 'L1', name: 'North 2024', areaHectares: 2 },
    { id: 'L2', name: 'North 2025', areaHectares: 2 },
    { id: 'L3', name: 'North 2026', areaHectares: 2 },
  ]);
  mergeRemote('feedTypes', [{ id: 'ft', name: 'Hay', unit: 'bale', dmPct: 85 }]);
  mergeRemote('batches', [{ id: 'b', feedTypeId: 'ft', unit: 'bale', weightPerUnitKg: 400, dmPct: 85 }]);
  mergeRemote('harvestEvents', events);
  mergeRemote('harvestEventFields', fields);
  mergeRemote('farmSettings', settings ? [settings] : []);
  const tab = renderHayHarvestedTab();
  document.body.appendChild(tab);
  return tab;
}

const seasonText = (tab) => tab.querySelector('[data-testid="reports-hay-season-line"]').textContent;
const nextBtn = (tab) => tab.querySelector('[data-testid="reports-hay-next"]');
const latest = (tab) => tab.querySelector('[data-testid="reports-hay-latest-season"]');

describe('Hay harvested UI stepper', () => {
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });
  const events = [
    { id: 'e24', date: '2024-06-01' },
    { id: 'e25', date: '2025-06-01' },
    { id: 'e26', date: '2026-06-01' },
    { id: 'gap', date: '2025-12-01' },
  ];
  const fields = [
    { id: 'r24', harvestEventId: 'e24', locationId: 'L1', feedTypeId: 'ft', batchId: 'b', quantity: 1, unit: 'bale' },
    { id: 'r25', harvestEventId: 'e25', locationId: 'L2', feedTypeId: 'ft', batchId: 'b', quantity: 1, unit: 'bale' },
    { id: 'r26', harvestEventId: 'e26', locationId: 'L3', feedTypeId: 'ft', batchId: 'b', quantity: 1, unit: 'bale' },
    { id: 'rg', harvestEventId: 'gap', locationId: 'L2', feedTypeId: 'ft', batchId: 'b', quantity: 1, unit: 'bale' },
  ];

  for (const today of ['2026-06-15T16:00:00Z', '2026-12-30T16:00:00Z']) {
    it('steps a gap farm from the newest season and back, today ' + today, () => {
      const tab = seedHay({ settings: APR, today, events, fields });
      expect(seasonText(tab)).toContain('2026-04-15 – 2026-11-15');
      expect(nextBtn(tab).disabled).toBe(true);
      expect(latest(tab).textContent).toBe('Latest season: Next season is not available yet.');
      expect(nextBtn(tab).getAttribute('aria-describedby')).toBe('reports-hay-latest-season');

      tab.querySelector('[data-testid="reports-hay-prev"]').click();
      expect(seasonText(tab)).toContain('2025-04-15 – 2025-11-15');
      expect(nextBtn(tab).disabled).toBe(false);
      expect(latest(tab)).toBeNull();
      expect(tab.textContent).toContain('North 2025');
      expect(tab.querySelector('[data-testid="reports-hay-unplaced-note"]').textContent)
        .toContain('Note: 1 harvest is dated between farm seasons and is not counted in any season.');

      tab.querySelector('[data-testid="reports-hay-prev"]').click();
      expect(seasonText(tab)).toContain('2024-04-15 – 2024-11-15');
      expect(nextBtn(tab).disabled).toBe(false);
      expect(latest(tab)).toBeNull();
      expect(tab.textContent).toContain('North 2024');

      nextBtn(tab).click();
      expect(seasonText(tab)).toContain('2025-04-15 – 2025-11-15');
      expect(tab.textContent).toContain('North 2025');

      nextBtn(tab).click();
      expect(seasonText(tab)).toContain('2026-04-15 – 2026-11-15');
      expect(tab.textContent).toContain('North 2026');
      expect(nextBtn(tab).disabled).toBe(true);
      expect(latest(tab).textContent).toBe('Latest season: Next season is not available yet.');
      nextBtn(tab).click();
      expect(seasonText(tab)).toContain('2026-04-15 – 2026-11-15');
    });
  }

  it('shows the latest-season text on a calendar-year farm', () => {
    const tab = seedHay({
      settings: null,
      today: '2026-06-15T16:00:00Z',
      events: [{ id: 'e26', date: '2026-06-01' }],
      fields: [{ id: 'r26', harvestEventId: 'e26', locationId: 'L3', feedTypeId: 'ft', batchId: 'b', quantity: 1, unit: 'bale' }],
    });
    expect(seasonText(tab)).toContain('2026-01-01 – 2026-12-31');
    expect(nextBtn(tab).disabled).toBe(true);
    expect(latest(tab).textContent).toBe('Latest season: Next season is not available yet.');
    tab.querySelector('[data-testid="reports-hay-prev"]').click();
    expect(nextBtn(tab).disabled).toBe(false);
    expect(latest(tab)).toBeNull();
    nextBtn(tab).click();
    expect(seasonText(tab)).toContain('2026-01-01 – 2026-12-31');
    expect(nextBtn(tab).disabled).toBe(true);
  });

  it('uses the farm date at the season boundary', () => {
    const tab = seedHay({ settings: APR, today: '2027-04-15T02:00:00Z', events, fields });
    expect(seasonText(tab)).toContain('2026-04-15 – 2026-11-15');
    expect(nextBtn(tab).disabled).toBe(true);
    expect(latest(tab)).toBeTruthy();
  });
});

describe('shared period bar', () => {
  afterEach(() => { document.body.innerHTML = ''; window.location.hash = ''; });

  it('steps Next forward on a gap farm, including future seasons', () => {
    window.location.hash = '#/reports/locations';
    const host = document.createElement('div');
    document.body.appendChild(host);
    mountReportPeriod(host, { today: '2026-12-30', farmSettings: APR, onChange: () => {} });
    const q = (id) => host.querySelector('[data-testid="' + id + '"]');
    q('reports-period-this-season').click();
    q('reports-period-prev').click();
    q('reports-period-prev').click();
    expect(q('reports-period-start').value).toBe('2024-04-15');
    expect(q('reports-period-end').value).toBe('2024-11-15');
    q('reports-period-next').click();
    expect(q('reports-period-start').value).toBe('2025-04-15');
    expect(window.location.hash).toContain('start=2025-04-15');
    expect(window.location.hash).toContain('end=2025-11-15');
    q('reports-period-next').click();
    expect(q('reports-period-start').value).toBe('2026-04-15');
    q('reports-period-next').click();
    expect(q('reports-period-start').value).toBe('2027-04-15');
    expect(q('reports-period-end').value).toBe('2027-11-15');
    expect(q('reports-period-next').disabled).toBe(false);
  });

  it('moves from All to the next season and from a gap custom range to the following season', () => {
    window.location.hash = '#/reports/storedFeedInventory';
    const host = document.createElement('div');
    document.body.appendChild(host);
    mountReportPeriod(host, { today: '2026-12-30', farmSettings: APR, allowAll: true, onChange: () => {} });
    const q = (id) => host.querySelector('[data-testid="' + id + '"]');
    q('reports-period-all').click();
    q('reports-period-next').click();
    expect(q('reports-period-start').value).toBe('2027-04-15');

    window.location.hash = '#/reports/storedFeedInventory?start=2025-12-01&end=2025-12-01';
    const host2 = document.createElement('div');
    document.body.appendChild(host2);
    mountReportPeriod(host2, { today: '2026-12-30', farmSettings: APR, allowAll: true, onChange: () => {} });
    host2.querySelector('[data-testid="reports-period-next"]').click();
    expect(host2.querySelector('[data-testid="reports-period-start"]').value).toBe('2026-04-15');
    expect(host2.querySelector('[data-testid="reports-period-end"]').value).toBe('2026-11-15');
  });
});
