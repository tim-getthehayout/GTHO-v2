import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '../../src/calcs/register-all.js';
import { valueBatchQuantity, computeFarmNutrientBalance } from '../../src/calcs/farm-nutrient-balance.js';
import { computeHayHarvestedByField } from '../../src/calcs/hay-harvested.js';
import { calvingDateOf, calendarDateOf } from '../../src/calcs/lactation.js';
import { _reset, mergeRemote } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { renderHayHarvestedTab, resetHayHarvestedTabState } from '../../src/features/reports/hay-harvested-report.js';
import { runToolCall } from '../../src/features/connector/server/tools.js';

beforeEach(() => setLocale('en', enLocale));

const feedType = { id: 'ft', name: 'Hay', dmPct: null, weightPerUnitKg: 10, nPct: 2, pPct: 0.3, kPct: 2 };
const batchNull = { id: 'b', feedTypeId: 'ft', weightPerUnitKg: 10, dmPct: null };

describe('null DM % in valueBatchQuantity', () => {
  it('returns unknown nutrients when DM % is missing on the batch and feed type', () => {
    expect(valueBatchQuantity(2, batchNull, { feedTypes: [feedType] })).toEqual({ n: null, p: null, k: null, ok: false });
  });

  it('keeps quantity 0 as zeros and ok', () => {
    expect(valueBatchQuantity(0, batchNull, { feedTypes: [feedType] })).toEqual({ n: 0, p: 0, k: 0, ok: true });
  });

  it('uses DM % from the feed type when the batch has none', () => {
    const valued = valueBatchQuantity(2, batchNull, { feedTypes: [{ ...feedType, dmPct: 50 }] });
    expect(valued.ok).toBe(true);
    expect(valued.n).toBeCloseTo(0.2, 8);
  });

  it('counts an own stored batch with no DM % as skipped and partial, without booking 0', () => {
    const hay = { id: 'ft-hay', name: 'Grass hay', category: 'hay', unit: 'bale', dmPct: null, defaultWeightKg: 500, nPct: 2, pPct: 0.3, kPct: 2 };
    const batch = { id: 'b-prior', name: 'Prior cut', feedTypeId: 'ft-hay', source: 'harvest', unit: 'bale', quantity: 10, remaining: 10, weightPerUnitKg: 500, dmPct: null };
    const ctx = {
      windowStart: '2026-06-01', windowEnd: '2026-06-30', today: '2026-06-30',
      locations: [{ id: 'H1', name: 'Hay Field', type: 'land', landUse: 'crop', areaHectares: 4 }],
      feedTypes: [hay],
      batches: [batch],
      harvestEvents: [{ id: 'he-1', date: '2026-05-15' }],
      harvestEventFields: [
        { id: 'hf-1', harvestEventId: 'he-1', locationId: 'H1', feedTypeId: 'ft-hay', quantity: 10, weightPerUnitKg: 500, dmPct: 85, batchId: 'b-prior' },
      ],
      feedEntries: [], batchAdjustments: [], amendments: [], amendmentLocations: [],
      batchNutritionalProfiles: [{ batchId: 'b-prior', nPct: 2, pPct: 0.3, kPct: 2 }],
      forageTypes: [],
    };
    const known = computeFarmNutrientBalance({
      ...ctx,
      feedTypes: [{ ...hay, dmPct: 85 }],
      batches: [{ ...batch, dmPct: 85 }],
    });
    const unknown = computeFarmNutrientBalance(ctx);
    expect(unknown.skipped).toBeGreaterThan(known.skipped);
    expect(unknown.partial).toBe(true);
    expect(known.storageStart).toEqual({ n: 85, p: 12.75, k: 85 });
    expect(known.skipped).toBe(0);
    expect(known.partial).toBe(false);
    expect(unknown.skipped).toBe(2);
    expect(unknown.storageStart).toEqual({ n: 0, p: 0, k: 0 });
  });
});

describe('OI-0360 calvingDateOf', () => {
  for (const stamp of ['2026-05-01T12:00:00Z', '2026-05-01T12:00:00.000Z', '2026-05-01T12:00:00+00:00', '2026-05-01']) {
    it(stamp + ' reads as 2026-05-01', () => {
      expect(calvingDateOf(stamp)).toBe('2026-05-01');
    });
  }
  it('a non-noon instant matches calendarDateOf', () => {
    const stamp = '2026-05-01T20:30:00Z';
    expect(calvingDateOf(stamp)).toBe(calendarDateOf(stamp));
  });
  it('null and empty stay null', () => {
    expect(calvingDateOf(null)).toBeNull();
    expect(calvingDateOf('')).toBeNull();
  });
});

const APR = { seasonStartMonth: 4, seasonStartDay: 15, seasonEndMonth: 11, seasonEndDay: 15 };
const WRAP = { seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 4, seasonEndDay: 30 };

function hay(events, fields, locations) {
  return {
    locations: locations || [{ id: 'L1', name: 'North', areaHectares: 2 }],
    feedTypes: [{ id: 'ft', name: 'Hay', unit: 'bale', dmPct: 85 }],
    batches: [{ id: 'b', feedTypeId: 'ft', unit: 'bale', weightPerUnitKg: 400, dmPct: 85 }],
    harvestEvents: events,
    harvestEventFields: fields,
  };
}
const fieldRow = (id, eventId, locationId = 'L1') => ({
  id, harvestEventId: eventId, locationId, feedTypeId: 'ft', batchId: 'b', quantity: 2, unit: 'bale',
});

describe('F1 gap-dated harvests', () => {
  it('counts a Dec 1 harvest on the season that ends Nov 15, and not on the next season', () => {
    const fx = hay(
      [{ id: 'in', date: '2026-06-01' }, { id: 'gap', date: '2026-12-01' }],
      [fieldRow('r1', 'in'), fieldRow('r2', 'gap')],
    );
    const viewed = computeHayHarvestedByField({ ...fx, farmSettings: APR, today: '2026-06-01', on: '2026-06-01' });
    expect(viewed.season).toEqual({ start: '2026-04-15', end: '2026-11-15', inProgress: true });
    expect(viewed.outsideSeasonRows).toBe(1);
    expect(viewed.unknown).toContain('harvest_outside_season');
    expect(viewed.fields.flatMap(f => f.cuttings.flatMap(c => c.lines.map(l => l.date)))).toEqual(['2026-06-01']);

    const next = computeHayHarvestedByField({ ...fx, farmSettings: APR, today: '2027-06-01', on: '2027-06-01' });
    expect(next.season.start).toBe('2027-04-15');
    expect(next.outsideSeasonRows).toBe(0);
    expect(next.fields.flatMap(f => f.cuttings.flatMap(c => c.lines.map(l => l.date)))).not.toContain('2026-12-01');
  });

  it('counts a wrapped-season gap harvest on the season ending 2026-04-30', () => {
    const fx = hay([{ id: 'gap', date: '2026-07-01' }], [fieldRow('r1', 'gap')]);
    const viewed = computeHayHarvestedByField({ ...fx, farmSettings: WRAP, today: '2026-08-01', on: '2026-08-01' });
    expect(viewed.season.start).toBe('2025-10-01');
    expect(viewed.season.end).toBe('2026-04-30');
    expect(viewed.outsideSeasonRows).toBe(1);
    expect(viewed.fields).toHaveLength(0);
  });

  it('calendar-year farm never counts outside-season rows', () => {
    const fx = hay([{ id: 'd', date: '2026-12-01' }], [fieldRow('r1', 'd')]);
    const viewed = computeHayHarvestedByField({ ...fx, farmSettings: null, today: '2026-06-01', on: '2026-06-01' });
    expect(viewed.outsideSeasonRows).toBe(0);
  });

  it('counts the day after season end and not the next season start', () => {
    const fx = hay(
      [{ id: 'a', date: '2026-11-16' }, { id: 'b', date: '2027-04-15' }],
      [fieldRow('r1', 'a'), fieldRow('r2', 'b')],
    );
    const viewed = computeHayHarvestedByField({ ...fx, farmSettings: APR, today: '2026-06-01', on: '2026-06-01' });
    expect(viewed.outsideSeasonRows).toBe(1);
    const next = computeHayHarvestedByField({ ...fx, farmSettings: APR, today: '2027-06-01', on: '2027-06-01' });
    expect(next.fields.flatMap(f => f.cuttings.flatMap(c => c.lines.map(l => l.date)))).toContain('2027-04-15');
  });

  it('respects the locationId filter', () => {
    const fx = hay(
      [{ id: 'g1', date: '2026-12-01' }, { id: 'g2', date: '2026-12-02' }],
      [fieldRow('r1', 'g1', 'L1'), fieldRow('r2', 'g2', 'L2')],
      [{ id: 'L1', name: 'North' }, { id: 'L2', name: 'South' }],
    );
    const all = computeHayHarvestedByField({ ...fx, farmSettings: APR, today: '2026-06-01', on: '2026-06-01' });
    const one = computeHayHarvestedByField({ ...fx, farmSettings: APR, today: '2026-06-01', on: '2026-06-01', locationId: 'L1' });
    expect(all.outsideSeasonRows).toBe(2);
    expect(one.outsideSeasonRows).toBe(1);
  });
});

describe('F3 unnamed fields sort last', () => {
  it('puts a field with no location name after named fields', () => {
    const fx = hay(
      [{ id: 'a', date: '2026-06-01' }, { id: 'b', date: '2026-06-02' }],
      [fieldRow('r1', 'a', 'L1'), fieldRow('r2', 'b', 'L2')],
      [{ id: 'L2', name: 'Zed' }],
    );
    const viewed = computeHayHarvestedByField({ ...fx, farmSettings: APR, today: '2026-06-01', on: '2026-06-01' });
    expect(viewed.fields.map(f => f.locationId)).toEqual(['L2', 'L1']);
    expect(viewed.fields[1].name).toBeNull();
  });
});

describe('F4 hay harvested note', () => {
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

  function mount({ events, fields, settings, today }) {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(today + 'T15:00:00Z'));
    resetHayHarvestedTabState();
    _reset();
    const fx = hay(events, fields);
    mergeRemote('operations', [{ id: 'op', name: 'Farm', timezone: 'America/New_York', unitSystem: 'imperial' }]);
    mergeRemote('locations', fx.locations);
    mergeRemote('feedTypes', fx.feedTypes);
    mergeRemote('batches', fx.batches);
    mergeRemote('harvestEvents', fx.harvestEvents);
    mergeRemote('harvestEventFields', fx.harvestEventFields);
    mergeRemote('farmSettings', settings ? [settings] : []);
    const tab = renderHayHarvestedTab();
    document.body.appendChild(tab);
    return tab;
  }

  it('shows both note lines for a gap row and an undated row', () => {
    const tab = mount({
      events: [{ id: 'in', date: '2026-06-01' }, { id: 'gap', date: '2026-12-01' }, { id: 'u', date: null }],
      fields: [fieldRow('r1', 'in'), fieldRow('r2', 'gap'), fieldRow('r3', 'u')],
      settings: APR,
      today: '2026-06-15',
    });
    const note = tab.querySelector('[data-testid="reports-hay-unplaced-note"]');
    expect(note).toBeTruthy();
    expect(note.textContent).toContain('Note: 1 harvest is dated between farm seasons and is not counted in any season.');
    expect(note.textContent).toContain('Note: 1 harvest has no date and is not counted in any season.');
  });

  it('shows the gap note when the season has no fields', () => {
    const tab = mount({
      events: [{ id: 'gap', date: '2026-12-01' }],
      fields: [fieldRow('r2', 'gap')],
      settings: APR,
      today: '2026-06-15',
    });
    expect(tab.querySelector('[data-testid="reports-hay-empty"]')).toBeTruthy();
    const note = tab.querySelector('[data-testid="reports-hay-unplaced-note"]');
    expect(note).toBeTruthy();
    expect(note.textContent).toContain('Note: 1 harvest is dated between farm seasons and is not counted in any season.');
    const empty = tab.querySelector('[data-testid="reports-hay-empty"]');
    expect(note.compareDocumentPosition(empty) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows no note when both counts are 0', () => {
    const tab = mount({
      events: [{ id: 'in', date: '2026-06-01' }],
      fields: [fieldRow('r1', 'in')],
      settings: APR,
      today: '2026-06-15',
    });
    expect(tab.querySelector('[data-testid="reports-hay-unplaced-note"]')).toBeNull();
  });
});
