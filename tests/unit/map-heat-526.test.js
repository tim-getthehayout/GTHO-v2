/**
 * @file #526 MAP-1 — pasture DM per acre by paddock for the map heat layers.
 * The calc wraps computeLocationMetrics (same number as the Locations DMI/ac column);
 * window default and clip, daily floor, area share, Unknown vs known 0, eligibility,
 * quintile bins, the bale-grazing top 10 (ties, fewer than 10, no-data excluded).
 */
import { describe, it, expect } from 'vitest';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/feed-pools.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/window-helpers.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import {
  computeMapHeat, defaultMapWindow, quintileBins, topRankColor, mapPastureForLocation,
  HEAT_BIN_COLORS, TOP10_COLORS,
} from '../../src/calcs/map-heat.js';
import { computeLocationMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';

const TODAY = '2026-12-01';
const WIN = { windowStart: '2025-12-01', windowEnd: '2026-12-01', today: TODAY };
const cls = { id: 'ac1', species: 'beef_cattle', dmiPct: 2.5, excretionNRate: 0.145, excretionPRate: 0.041, excretionKRate: 0.136 };

/** Rows for one paddock grazed by `head` 453.6-kg cows from `start` to `end`. */
function grazed({ id, name = id, head = 10, ha = 4, type = 'land', landUse = 'pasture', start = '2026-06-01', end = '2026-06-10' }) {
  const loc = { id, name, type, landUse, areaHectares: ha };
  const ev = { id: `ev-${id}`, dateOut: end };
  const pw = { id: `pw-${id}`, eventId: ev.id, locationId: id, dateOpened: start, dateClosed: end, areaPct: 100 };
  const gw = { id: `gw-${id}`, eventId: ev.id, groupId: `g-${id}`, animalClassId: 'ac1', dateJoined: start, dateLeft: end, headCount: head, avgWeightKg: 453.6 };
  return { loc, ev, pw, gw };
}

function build(parts, { extra = {} } = {}) {
  // One group per paddock (a group is in one event at a time); live heads come from memberships.
  const animals = [];
  const memberships = [];
  for (const p of parts.filter(x => x.gw)) {
    for (let i = 0; i < p.gw.headCount; i += 1) {
      animals.push({ id: `${p.gw.groupId}-${i}`, classId: 'ac1', archived: false, status: 'active' });
      memberships.push({ id: `m-${p.gw.groupId}-${i}`, animalId: `${p.gw.groupId}-${i}`, groupId: p.gw.groupId, dateJoined: '2020-01-01', dateLeft: null });
    }
  }
  const locations = parts.map(p => p.loc);
  const ctx = {
    events: parts.filter(p => p.ev).map(p => p.ev),
    paddockWindows: parts.filter(p => p.pw).map(p => p.pw),
    groupWindows: parts.filter(p => p.gw).map(p => p.gw),
    memberships,
    animals,
    animalClasses: [cls],
    animalWeightRecords: [],
    locations,
    observations: [],
    feedEntries: [],
    feedChecks: [],
    feedCheckItems: [],
    batches: [],
    feedTypes: [],
    batchNutritionalProfiles: [],
    ...extra,
  };
  return { locations, ctx };
}

const run = (parts, win = WIN, extra) => {
  const { locations, ctx } = build(parts, { extra });
  return computeMapHeat(locations, ctx, win);
};
const dry = (id, over = {}) => ({ loc: { id, name: id, type: 'land', landUse: 'pasture', areaHectares: 4, ...over } });

describe('MAP-1 registration and window', () => {
  it('is registered as MAP-1 in the map category', () => {
    const calc = getCalcByName('MAP-1');
    expect(calc.category).toBe('map');
    expect(calc.fn).toBe(computeMapHeat);
  });

  it('default window: today and the same date 12 months earlier, inclusive', () => {
    expect(defaultMapWindow('2026-12-01')).toEqual({ start: '2025-12-01', end: '2026-12-01' });
    expect(defaultMapWindow('2026-01-31')).toEqual({ start: '2025-01-31', end: '2026-01-31' });
  });

  it('Feb 29 clamps to Feb 28 twelve months earlier in a non-leap year', () => {
    expect(defaultMapWindow('2028-02-29')).toEqual({ start: '2027-02-28', end: '2028-02-29' });
  });
});

describe('MAP-1 value = the Locations DMI/ac number', () => {
  it('equals computeLocationMetrics dmiPerHa for the same window', () => {
    const a = grazed({ id: 'A', head: 12, ha: 5 });
    const { locations, ctx } = build([a]);
    const m = computeLocationMetrics(a.loc, { ...ctx, ...WIN, locations });
    const heat = computeMapHeat(locations, ctx, WIN);
    const row = heat.byLocation.get('A');
    expect(row.status).toBe('known');
    expect(row.pastureDmPerHa).toBe(m.dmiPerHa);
    expect(row.pastureDmKg).toBe(m.dmiKg);
    expect(row.areaHectares).toBe(5);
    // 9 counted days (the close day is not one) × 12 head × 453.6 kg × 2.5% = 1224.72 kg over 5 ha, all pasture.
    expect(row.pastureDmKg).toBeCloseTo(1224.72, 3);
    expect(row.pastureDmPerHa).toBeCloseTo(244.944, 3);
  });

  it('counts days: a Jun 1–10 graze counts 9 days (the close day is not one, and no day twice)', () => {
    const row = run([grazed({ id: 'A' })]).byLocation.get('A');
    expect(row.countedDays).toBe(9);
  });

  it('clips days after today (a window ending in the future counts only to today)', () => {
    const open = grazed({ id: 'A', start: '2026-11-25', end: '2026-12-10' });
    open.ev.dateOut = null; open.pw.dateClosed = null; open.gw.dateLeft = null;
    const row = run([open], { ...WIN, windowEnd: '2027-06-01' }).byLocation.get('A');
    expect(row.countedDays).toBe(7); // Nov 25 … Dec 1
  });

  it('only days inside the window count (a pick that clips the graze)', () => {
    const row = run([grazed({ id: 'A', start: '2026-06-01', end: '2026-06-10' })], { ...WIN, windowStart: '2026-06-06', windowEnd: '2026-06-30' }).byLocation.get('A');
    expect(row.countedDays).toBe(4); // Jun 6–9
  });

  it('multi-paddock event: the day splits by effective-area share', () => {
    const a = grazed({ id: 'A', ha: 3 });
    const b = grazed({ id: 'B', ha: 1 });
    // Same event on both paddocks.
    b.ev = a.ev; b.gw = null; b.pw = { ...b.pw, eventId: a.ev.id };
    const heat = run([a, b]);
    const ra = heat.byLocation.get('A');
    const rb = heat.byLocation.get('B');
    expect(ra.pastureDmKg / rb.pastureDmKg).toBeCloseTo(3, 6);
    expect(ra.pastureDmPerHa).toBeCloseTo(rb.pastureDmPerHa, 6); // equal per hectare
    expect(ra.pastureDmKg + rb.pastureDmKg).toBeCloseTo(9 * 10 * 453.6 * 0.025, 3);
  });

  it('daily floor: hay beyond need is not netted against other days', () => {
    // 3-day graze, need 340.2 kg DM; one 500 kg × 85% = 425 kg DM bale eaten, close check 0 left.
    const p = grazed({ id: 'A', start: '2026-06-01', end: '2026-06-03' });
    const feed = {
      feedEntries: [{ id: 'fe1', eventId: p.ev.id, locationId: 'A', date: '2026-06-01', time: '08:00', quantity: 1, weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85, kind: 'inventory_feeding', feedTypeId: 'hay' }],
      feedChecks: [{ id: 'fc1', eventId: p.ev.id, date: '2026-06-03', time: '20:00', isCloseReading: true }],
      feedCheckItems: [{ id: 'i1', feedCheckId: 'fc1', locationId: 'A', feedTypeId: 'hay', remainingQuantity: 0, weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85 }],
      feedTypes: [{ id: 'hay', unit: 'bale', nPct: 1.5, pPct: 0.2, kPct: 1.0, dmPct: 85 }],
    };
    const row = run([p], WIN, feed).byLocation.get('A');
    // Hay covered the whole need on counted days: a KNOWN 0 (not grey), with hay over need reported.
    expect(row.status).toBe('known');
    expect(row.pastureDmPerHa).toBe(0);
    expect(row.countedDays).toBe(2);
    expect(row.hayOverNeedKg).toBeGreaterThan(0);
  });
});

describe('MAP-1 Unknown, never 0', () => {
  it('an eligible paddock with no counted days is No data, not 0', () => {
    const row = run([dry('D')]).byLocation.get('D');
    expect(row.eligible).toBe(true);
    expect(row.status).toBe('unknown');
    expect(row.reason).toBe('noData');
    expect(row.countedDays).toBe(0);
    expect(row.pastureDmPerHa).toBeNull();
  });

  it('a paddock grazed outside the window has no counted days (No data)', () => {
    const heat = run([grazed({ id: 'A', start: '2025-01-01', end: '2025-01-10' })]);
    expect(heat.byLocation.get('A').status).toBe('unknown');
  });

  it('missing acreage is No acreage even when grazed', () => {
    const p = grazed({ id: 'A' });
    p.loc.areaHectares = null;
    const row = run([p]).byLocation.get('A');
    expect(row.status).toBe('unknown');
    expect(row.reason).toBe('noAcreage');
  });

  it('a graze with no usable weight drops out (Unknown, never 0)', () => {
    const p = grazed({ id: 'A' });
    p.gw.avgWeightKg = null;
    const { locations, ctx } = build([p], { extra: { animals: [], animalClasses: [cls] } });
    const row = computeMapHeat(locations, ctx, WIN).byLocation.get('A');
    expect(row.status).toBe('unknown');
    expect(row.pastureDmPerHa).toBeNull();
  });

  it('unknown paddocks are not in the bins and not ranked (N1)', () => {
    const heat = run([grazed({ id: 'A' }), dry('D')]);
    expect(heat.knownCount).toBe(1);
    expect(heat.ranked.map(r => r.locationId)).toEqual(['A']);
    expect(heat.byLocation.get('D').rank).toBeNull();
    expect(heat.byLocation.get('D').bin).toBeNull();
  });
});

describe('MAP-1 eligibility (X1)', () => {
  it('pasture, mixed_use and unset land_use are eligible; crop, confinement, storage and non-land are not', () => {
    const parts = [
      grazed({ id: 'pas', landUse: 'pasture' }),
      grazed({ id: 'mix', landUse: 'mixed_use' }),
      grazed({ id: 'unset', landUse: undefined }),
      grazed({ id: 'crop', landUse: 'crop' }),
      grazed({ id: 'conf', type: 'confinement', landUse: undefined }),
      grazed({ id: 'sto', type: 'storage', landUse: undefined }),
    ];
    const heat = run(parts);
    const eligible = (id) => heat.byLocation.get(id).eligible;
    expect(['pas', 'mix', 'unset'].map(eligible)).toEqual([true, true, true]);
    expect(['crop', 'conf', 'sto'].map(eligible)).toEqual([false, false, false]);
    expect(heat.knownCount).toBe(3);
    expect(heat.ranked.map(r => r.locationId).sort()).toEqual(['mix', 'pas', 'unset']);
    expect(heat.byLocation.get('crop').status).toBe('unknown');
    expect(heat.byLocation.get('crop').rank).toBeNull();
  });

  it('an ineligible paddock is never computed (outline only)', () => {
    const { ctx } = build([grazed({ id: 'crop', landUse: 'crop' })]);
    const row = mapPastureForLocation({ id: 'crop', name: 'crop', type: 'land', landUse: 'crop', areaHectares: 4 }, ctx, WIN);
    expect(row.eligible).toBe(false);
    expect(row.countedDays).toBe(0);
  });
});

describe('MAP-1 quintile bins', () => {
  it('splits into five contiguous equal-count groups, remainder on the high end', () => {
    expect(quintileBins(Array(10).fill({}))).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
    expect(quintileBins(Array(7).fill({}))).toEqual([0, 1, 2, 3, 3, 4, 4]);
  });

  it('sizes: n = 5k + r gives r groups of k + 1 at the top', () => {
    for (const n of [5, 6, 7, 8, 9, 11, 13, 66]) {
      const bins = quintileBins(Array(n).fill({}));
      const sizes = [0, 1, 2, 3, 4].map(b => bins.filter(x => x === b).length);
      const base = Math.floor(n / 5);
      const rem = n % 5;
      expect(sizes).toEqual([0, 1, 2, 3, 4].map(i => base + (i >= 5 - rem ? 1 : 0)));
      expect(bins).toEqual([...bins].sort((a, b) => a - b));
    }
  });

  it('fewer than five known: one bin per paddock, light to dark by value', () => {
    expect(quintileBins(Array(3).fill({}))).toEqual([0, 1, 2]);
    expect(quintileBins([])).toEqual([]);
    const heat = run([grazed({ id: 'A', head: 5 }), grazed({ id: 'B', head: 20 })]);
    expect(heat.byLocation.get('A').bin).toBe(0);
    expect(heat.byLocation.get('B').bin).toBe(1);
    expect(heat.bins.map(b => b.color)).toEqual(HEAT_BIN_COLORS.slice(0, 2));
  });

  it('assigns bins and a legend range per bin from the known values', () => {
    const parts = Array.from({ length: 10 }, (_, i) => grazed({ id: `P${i}`, head: 5 + i * 3 }));
    const heat = run(parts);
    expect(heat.bins).toHaveLength(5);
    expect(heat.bins.map(b => b.count)).toEqual([2, 2, 2, 2, 2]);
    expect(heat.bins.map(b => b.color)).toEqual(HEAT_BIN_COLORS);
    for (let i = 1; i < 5; i += 1) expect(heat.bins[i].min).toBeGreaterThan(heat.bins[i - 1].max);
    expect(heat.byLocation.get('P0').bin).toBe(0);
    expect(heat.byLocation.get('P9').bin).toBe(4);
  });
});

describe('MAP-1 bale-grazing top 10', () => {
  it('lowest pasture DM per acre is #1 and ranks ascend', () => {
    const parts = Array.from({ length: 12 }, (_, i) => grazed({ id: `P${i}`, head: 5 + i * 2 }));
    const heat = run(parts);
    expect(heat.ranked).toHaveLength(10);
    expect(heat.ranked.map(r => r.locationId)).toEqual(Array.from({ length: 10 }, (_, i) => `P${i}`));
    expect(heat.ranked.map(r => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(heat.byLocation.get('P10').rank).toBeNull();
    expect(heat.byLocation.get('P11').rank).toBeNull();
  });

  it('colours: #1 darkest tan, #10 lightest, the ten stops exactly when there are ten', () => {
    const heat = run(Array.from({ length: 10 }, (_, i) => grazed({ id: `P${i}`, head: 5 + i })));
    expect(heat.ranked.map(r => r.rankColor)).toEqual(TOP10_COLORS);
    expect(TOP10_COLORS[0]).toBe('#8C7444');
    expect(TOP10_COLORS[9]).toBe('#F2E8D2');
  });

  it('fewer than 10: numbered 1..n and the last is still the lightest tan', () => {
    const heat = run([grazed({ id: 'A', head: 5 }), grazed({ id: 'B', head: 9 }), grazed({ id: 'C', head: 20 })]);
    expect(heat.ranked.map(r => r.rank)).toEqual([1, 2, 3]);
    expect(heat.ranked[0].rankColor).toBe('#8C7444');
    expect(heat.ranked[2].rankColor).toBe('#F2E8D2');
    expect(topRankColor(1, 1)).toBe('#8C7444');
    expect(topRankColor(2, 3)).toMatch(/^#[0-9A-F]{6}$/);
  });

  it('ties: larger acres first, then name (case-insensitive), then id', () => {
    // Equal DM per hectare: head scales with area.
    const small = grazed({ id: 'id1', name: 'beta', head: 5, ha: 2 });
    const large = grazed({ id: 'id2', name: 'Zed', head: 10, ha: 4 });
    const tieA = grazed({ id: 'id3', name: 'alpha', head: 5, ha: 2 });
    const heat = run([small, large, tieA]);
    expect(heat.ranked.map(r => r.name)).toEqual(['Zed', 'alpha', 'beta']);
  });

  it('a known 0 is a real value: lightest green and the top bale-grazing candidate', () => {
    const p = grazed({ id: 'ZERO', start: '2026-06-01', end: '2026-06-03' });
    const feed = {
      feedEntries: [{ id: 'fe1', eventId: p.ev.id, locationId: 'ZERO', date: '2026-06-01', time: '08:00', quantity: 1, weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85, kind: 'inventory_feeding', feedTypeId: 'hay' }],
      feedChecks: [{ id: 'fc1', eventId: p.ev.id, date: '2026-06-03', time: '20:00', isCloseReading: true }],
      feedCheckItems: [{ id: 'i1', feedCheckId: 'fc1', locationId: 'ZERO', feedTypeId: 'hay', remainingQuantity: 0, weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85 }],
      feedTypes: [{ id: 'hay', unit: 'bale', nPct: 1.5, pPct: 0.2, kPct: 1.0, dmPct: 85 }],
    };
    const heat = run([p, grazed({ id: 'B', head: 15 }), dry('D')], WIN, feed);
    expect(heat.byLocation.get('ZERO').rank).toBe(1);
    expect(heat.byLocation.get('ZERO').bin).toBe(0);
    expect(heat.byLocation.get('D').rank).toBeNull();
  });

  it('a known paddock without a boundary still holds its rank in the calc output', () => {
    const heat = run([grazed({ id: 'A', head: 5 }), grazed({ id: 'B', head: 10 })]);
    expect(heat.byLocation.get('A').rank).toBe(1); // geojson is not an input to MAP-1
  });
});

describe('MAP-1 empty range', () => {
  it('start after end returns emptyRange with nothing known, without throwing', () => {
    const heat = run([grazed({ id: 'A' })], { windowStart: '2026-06-10', windowEnd: '2026-06-01', today: TODAY });
    expect(heat.emptyRange).toBe(true);
    expect(heat.knownCount).toBe(0);
    expect(heat.ranked).toEqual([]);
    expect(heat.bins).toEqual([]);
    expect(heat.byLocation.get('A').status).toBe('unknown');
  });

  it('a window entirely in the future counts no days', () => {
    const heat = run([grazed({ id: 'A' })], { windowStart: '2027-01-01', windowEnd: '2027-06-01', today: TODAY });
    expect(heat.emptyRange).toBe(false);
    expect(heat.byLocation.get('A').status).toBe('unknown');
  });
});
