/**
 * @file OI-0306 MAP-4 Imported fertility (brief session_briefs/OI-0306_IMPORTED_FERTILITY_MAP_2026-12-10.md
 * §4, §5, §7 T3–T9). Synthetic fixtures (the #533 bale-grazing rows): the calc, the invariants against
 * MAP-3 and Locations, the states, the bins and colours, and the map layer helpers.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import '../../src/calcs/core.js';
import {
  computeImportedFertility, computeImportedFertilityMap, IMPORTED_BIN_COLORS,
} from '../../src/calcs/imported-fertility.js';
import { computeBaleNpk } from '../../src/calcs/bale-npk.js';
import { TOP10_COLORS, NO_DATA_FILL } from '../../src/calcs/map-heat.js';
import { residualCredit } from '../../src/calcs/primitives/hay-credit.js';
import { computeLocationMetrics } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import {
  importedStyle, importedPopupLines, importedLegendModel, importedValueHover, robustScaleS,
} from '../../src/features/map/imported-layer.js';
import { loc, event, pw, gw, bales, check, ctxOf, closedBaleEvent } from '../fixtures/bale-grazed-533.js';
import { formatPerArea } from '../../src/utils/units.js';

beforeAll(() => setLocale('en', enLocale));

const L1 = loc('L1');
const ctxFor = (spec, locations = [L1]) => ctxOf({ locations, ...spec });
const flaggedNoClose = () => ({ ...closedBaleEvent(), checks: [] });
/** An ordinary graze (pasture) on L1 Oct 1–10 with hay bales fed on Oct 1 and a close check with some left. */
function grazeWithHay({ hay = 2, left = 1, unknownHay = false, locationId = 'L1', eventId = 'ev1', closed = true } = {}) {
  const feed = hay ? [bales(eventId, locationId, '2026-10-01', hay, unknownHay ? { weightPerUnitKgSnapshot: null, dmPctSnapshot: null } : {})] : [];
  return {
    events: [event(eventId, closed ? '2026-10-11' : null)],
    paddockWindows: [pw('pw-' + eventId, eventId, locationId, '2026-10-01', closed ? '2026-10-11' : null, { noPasture: false })],
    groupWindows: [gw('gw-' + eventId, eventId, '2026-10-01', closed ? '2026-10-11' : null)],
    feedEntries: feed,
    checks: closed && hay ? [check(eventId, locationId, '2026-10-11', left, { close: true })] : [],
  };
}

describe('MAP-4 registration (brief §8)', () => {
  it('is registered as a map calc answered by paddock_imported_fertility', () => {
    const c = getCalcByName('MAP-4');
    expect(c.title).toBe('Net Nutrient Flow by Paddock');
    expect(c.category).toBe('map');
    expect(c.connector.tools).toEqual(['paddock_imported_fertility']);
    expect(c.primitives).toContain('npk.storedShare');
  });
});

describe('MAP-4 T5 invariants', () => {
  it('all days flagged: MAP-4 N / P / K = MAP-3 = Locations manure; stored 100%', () => {
    const ctx = ctxFor(flaggedNoClose());
    const r = computeImportedFertility(L1, ctx);
    const m3 = computeBaleNpk(L1, ctx);
    const m = computeLocationMetrics(L1, ctx);
    expect(r.importedNKg).toBeGreaterThan(0);
    for (const [a, b] of [['importedNKg', 'nKg'], ['importedPKg', 'pKg'], ['importedKKg', 'kKg']]) {
      expect(r[a]).toBeCloseTo(m3[b], 9);
      expect(r[a]).toBeCloseTo(m[b], 9);
    }
    expect(r.importedNpkKg).toBeCloseTo(r.manureNpkKg, 9);
    expect(r.importedNpkPerHa).toBeCloseTo(r.importedNpkKg / 4, 9);
    expect(r.storedPctOfDmi).toBe(100);
    expect(r.baleDays).toBe(10);
    expect(r.partial).toBe(false);
  });

  it('an ordinary graze with hay: 0 < MAP-4 < manure, manure within Locations, stored % between 0 and 100', () => {
    const ctx = ctxFor(grazeWithHay());
    const r = computeImportedFertility(L1, ctx);
    const m = computeLocationMetrics(L1, ctx);
    expect(r.importedNpkKg).toBeGreaterThan(0);
    expect(r.importedNpkKg).toBeLessThan(r.manureNpkKg);
    expect(r.manureNpkKg).toBeLessThanOrEqual(m.nKg + m.pKg + m.kKg + 1e-9);
    expect(r.storedPctOfDmi).toBeGreaterThan(0);
    expect(r.storedPctOfDmi).toBeLessThan(100);
    expect(r.baleDays).toBe(0);
  });

  it('pure grazing (no hay): known 0, stored 0%', () => {
    const r = computeImportedFertility(L1, ctxFor(grazeWithHay({ hay: 0 })));
    expect(r.unknown).toBe(false);
    expect(r.importedNpkKg).toBe(0);
    expect(r.importedNpkPerHa).toBe(0);
    expect(r.manureNpkKg).toBeGreaterThan(0);
    expect(r.storedPctOfDmi).toBe(0);
  });
});

describe('MAP-4 states (brief §4.2, T4, T6, T7, pending)', () => {
  it('T4 flagged-only with unknown hay still counts s = 1', () => {
    const spec = flaggedNoClose();
    spec.feedEntries = [bales('ev1', 'L1', '2026-10-01', 2, { weightPerUnitKgSnapshot: null, dmPctSnapshot: null })];
    const r = computeImportedFertility(L1, ctxFor(spec));
    expect(r.unknown).toBe(false);
    expect(r.partial).toBe(false);
    expect(r.importedNpkKg).toBeCloseTo(r.manureNpkKg, 9);
    expect(r.storedPctOfDmi).toBe(100);
  });

  it('T6 unknown hay on a grazing day: the day adds nothing; only unknown days → unknown (No data)', () => {
    const g = grazeWithHay({ unknownHay: true });
    // §13.11: a closing count at the start of the close day leaves that day measured, so read it at noon.
    g.checks[0].feedChecks[0].time = '12:00';
    const r = computeImportedFertility(L1, ctxFor(g));
    expect(r.unknown).toBe(true);
    expect(r.importedNpkKg).toBeNull();
    expect(r.importedNpkPerHa).toBeNull();
  });

  it('T6 partial: a known flagged event plus an unknown-hay graze on the same paddock', () => {
    const a = flaggedNoClose();
    const b = {
      events: [event('ev2', '2026-10-21')],
      paddockWindows: [pw('pw-ev2', 'ev2', 'L1', '2026-10-12', '2026-10-21', { noPasture: false })],
      groupWindows: [gw('gw-ev2', 'ev2', '2026-10-12', '2026-10-21')],
      feedEntries: [bales('ev2', 'L1', '2026-10-12', 2, { weightPerUnitKgSnapshot: null, dmPctSnapshot: null })],
      checks: [check('ev2', 'L1', '2026-10-21', 1, { close: true })],
    };
    const spec = {
      events: [...a.events, ...b.events], paddockWindows: [...a.paddockWindows, ...b.paddockWindows],
      groupWindows: [...a.groupWindows, ...b.groupWindows], feedEntries: [...a.feedEntries, ...b.feedEntries], checks: b.checks,
    };
    const r = computeImportedFertility(L1, ctxFor(spec));
    const flaggedOnly = computeImportedFertility(L1, ctxFor(a));
    expect(r.partial).toBe(true);
    expect(r.unknown).toBe(false);
    expect(r.importedNpkKg).toBeCloseTo(flaggedOnly.importedNpkKg, 9);
  });

  it('T7 no acreage: totals known, per-area null, map status noAcreage', () => {
    const L = loc('L1', { areaHectares: null });
    const ctx = ctxFor(flaggedNoClose(), [L]);
    const r = computeImportedFertility(L, ctx);
    expect(r.importedNpkKg).toBeGreaterThan(0);
    expect(r.importedNpkPerHa).toBeNull();
    const map = computeImportedFertilityMap([L], ctx, { windowStart: ctx.windowStart, windowEnd: ctx.windowEnd, today: ctx.today });
    expect(map.byLocation.get('L1').status).toBe('noAcreage');
    expect(map.knownCount).toBe(0);
  });

  it('pending: an open graze with hay out and no check yet counts s = 0 and asks for a feed check', () => {
    const r = computeImportedFertility(L1, ctxFor(grazeWithHay({ closed: false })));
    expect(r.unknown).toBe(false);
    expect(r.importedNpkKg).toBe(0);
    expect(r.feedCheckNeeded).toBe(true);
  });

  it('ineligible locations: eligible false, every value null', () => {
    for (const over of [{ landUse: 'crop' }, { landUse: 'confinement' }, { archived: true }]) {
      const L = loc('L1', over);
      const r = computeImportedFertility(L, ctxFor(flaggedNoClose(), [L]));
      expect(r.eligible).toBe(false);
      expect(r.importedNpkKg).toBeNull();
    }
  });

  it('the range clips: a window wholly before windowStart adds nothing (bale days 0)', () => {
    const ctx = { ...ctxFor(flaggedNoClose()), windowStart: '2026-10-20' };
    const r = computeImportedFertility(L1, ctx);
    expect(r.importedNpkKg).toBe(0);
    expect(r.baleDays).toBe(0);
  });
});

describe('MAP-4 T8 leftover hay changes the shading value (Total) and the residual, not Livestock', () => {
  it('a close reading with hay left changes Total and the residual, not Livestock', () => {
    const none = computeImportedFertility(L1, ctxFor(closedBaleEvent({ left: 0 })));
    const some = computeImportedFertility(L1, ctxFor(closedBaleEvent({ left: 1 })));
    expect(some.leftoverNpkKg).toBeGreaterThan(none.leftoverNpkKg);
    expect(some.residualNpkKg).toBeGreaterThan(none.residualNpkKg);
    expect(some.importedNpkKg).toBeCloseTo(none.importedNpkKg, 9);
    expect(some.importedNpkPerHa).toBeCloseTo(none.importedNpkPerHa, 9);
    expect(some.totalNpkKg).toBeGreaterThan(none.totalNpkKg);
    expect(some.totalNpkPerHa).toBeGreaterThan(none.totalNpkPerHa);
  });
});

/** n paddocks, paddock i bale-grazed (flagged) for i + 1 days from Oct 1. */
function ladder(n) {
  const locations = [];
  const spec = { events: [], paddockWindows: [], groupWindows: [] };
  for (let i = 0; i < n; i++) {
    const id = 'P' + i;
    locations.push(loc(id));
    const close = '2026-10-' + String(2 + i).padStart(2, '0');
    spec.events.push(event('e' + i, close));
    spec.paddockWindows.push(pw('pw' + i, 'e' + i, id, '2026-10-01', close));
    spec.groupWindows.push({ ...gw('gw' + i, 'e' + i, '2026-10-01', close), groupId: 'h' + i });
  }
  const ctx = ctxOf({ locations, ...spec });
  return { locations, ctx };
}

describe('MAP-4 T9 bins and colours (brief §5)', () => {
  it('five tan stops of the stored-feed ramp, lightest → darkest', () => {
    expect(IMPORTED_BIN_COLORS).toEqual(['#EADBBF', '#D9C29A', '#C9A875', '#AB8E5D', '#8C7444']);
    for (const c of IMPORTED_BIN_COLORS) expect(TOP10_COLORS).toContain(c);
  });

  it('shades by signed Net per area: more Net is a stronger green, and the tan bins are unused', () => {
    const { locations, ctx } = ladder(10);
    const map = computeImportedFertilityMap(locations, ctx, { windowStart: ctx.windowStart, windowEnd: ctx.windowEnd, today: ctx.today });
    expect(map.knownCount).toBe(10);
    expect(map.bins).toEqual([]);
    expect(map.cuts).toBeNull();
    expect(map.scaleS).toBeGreaterThan(0);
    const rows = locations.map(l => map.byLocation.get(l.id));
    for (const row of rows) {
      expect(row.bin).toBeNull();
      expect(row.netNpkPerHa).toBeCloseTo(row.totalNpkPerHa, 9);
      expect(row.shadeV).toBe(row.netNpkPerHa);
    }
    for (let i = 1; i < rows.length; i++) expect(rows[i].shadeT).toBeGreaterThan(rows[i - 1].shadeT);
    const top = importedStyle(rows[9], map);
    expect(top).toMatchObject({ color: '#1B5E20', weight: 2, fillOpacity: 0.75 });
    expect(top.fillColor).toMatch(/^#[0-9A-F]{6}$/);
    expect(top.className).toBeUndefined();
  });

  it('fewer than five known: still one signed scale, no quintile cuts', () => {
    const { locations, ctx } = ladder(3);
    const map = computeImportedFertilityMap(locations, ctx, { windowStart: ctx.windowStart, windowEnd: ctx.windowEnd, today: ctx.today });
    expect(map.cuts).toBeNull();
    expect(map.scaleS).toBeGreaterThan(0);
    const ts = locations.map(l => map.byLocation.get(l.id).shadeT);
    expect(new Set(ts).size).toBe(3);
  });

  it('an empty range: no bins, every row outline', () => {
    const { locations, ctx } = ladder(3);
    const map = computeImportedFertilityMap(locations, ctx, { windowStart: '2026-11-01', windowEnd: '2026-10-01', today: ctx.today });
    expect(map.emptyRange).toBe(true);
    expect(map.bins).toEqual([]);
    expect(importedStyle(map.byLocation.get('P0'), map)).toMatchObject({ fill: false });
  });
});

describe('MAP-4 map layer helpers (brief §6)', () => {
  const { locations, ctx } = ladder(10);
  const map = computeImportedFertilityMap(locations, ctx, { windowStart: ctx.windowStart, windowEnd: ctx.windowEnd, today: ctx.today });

  it('style: known positive Net → green; unknown / no acreage → grey No data; ineligible → outline', () => {
    const top = map.byLocation.get('P9');
    const topStyle = importedStyle(top, map);
    expect(topStyle).toMatchObject({ color: '#1B5E20', weight: 2, fillOpacity: 0.75 });
    expect(topStyle.fillColor).toMatch(/^#[0-9A-F]{6}$/);
    expect(topStyle.className).toBeUndefined();
    const lowStyle = importedStyle(map.byLocation.get('P0'), map);
    expect(lowStyle.fillColor).toMatch(/^#[0-9A-F]{6}$/);
    expect(lowStyle.fillOpacity).toBe(0.75);
    expect(parseInt(topStyle.fillColor.slice(1, 3), 16)).toBeLessThan(parseInt(lowStyle.fillColor.slice(1, 3), 16));
    expect(importedStyle({ eligible: true, status: 'unknown' }, map).fillColor).toBe(NO_DATA_FILL);
    expect(importedStyle({ eligible: true, status: 'noAcreage' }, map).fillColor).toBe(NO_DATA_FILL);
    expect(importedStyle({ eligible: false }, map)).toMatchObject({ fill: false, fillOpacity: 0 });
  });

  it('legend: unit line, diverging signed ends, 0, no Most or Least, new caption', () => {
    const m = importedLegendModel(map, 'imperial');
    expect(m.unit).toBe('Net Nutrient Flow (N + P + K, elemental) per acre (lb/ac)');
    expect(m.diverging).toBe(true);
    expect(m.tiers).toBeUndefined();
    expect(m.items).toEqual([]);
    expect(m.zero).toBe('0');
    expect(m.loss.startsWith('\u2212')).toBe(true);
    expect(m.gain.startsWith('+')).toBe(true);
    expect(m.caption).toBe('Net nutrient balance: bought stored feed, fertilizer, own hay and spread manure moved in, minus hay harvested from the field. Green = net gain, red = net loss; darker = larger net.');
    expect(importedLegendModel({ emptyRange: false, knownCount: 0, bins: [], cuts: null }, 'imperial').caption)
      .toBe('No paddock has Net Nutrient Flow data in this range.');
    expect(importedLegendModel({ emptyRange: true })).toEqual({ items: [], caption: '' });
  });

  it('a scale of 0 labels both ends "0", and a known zero stays nearly transparent', () => {
    const locs = [loc('Z0')];
    const spec = {
      events: [event('ze0', '2026-10-05')],
      paddockWindows: [pw('zpw0', 'ze0', 'Z0', '2026-10-01', '2026-10-05', { noPasture: false })],
      groupWindows: [{ ...gw('zgw0', 'ze0', '2026-10-01', '2026-10-05'), groupId: 'zg0' }],
    };
    const zc = ctxOf({ locations: locs, ...spec });
    const zm = computeImportedFertilityMap(locs, zc, { windowStart: zc.windowStart, windowEnd: zc.windowEnd, today: zc.today });
    expect(zm.byLocation.get('Z0').netNpkKg).toBe(0);
    expect(zm.scaleS).toBe(0);
    const zl = importedLegendModel(zm, 'imperial');
    expect(zl.scaleS).toBe(0);
    expect(zl.diverging).toBe(true);
    expect(zl.items).toEqual([]);
    expect(zl.loss).toBe('0');
    expect(zl.gain).toBe('0');
    expect(zl.zero).toBe('0');
    expect(zl.clamped).toBe(false);
    expect(zl.clampNote).toBe('');
    expect(importedStyle(zm.byLocation.get('Z0'), zm)).toMatchObject({ fillColor: 'transparent', fillOpacity: 0.05, color: '#9C9A94' });
  });

  it('popup lines in order: heading, Livestock, Residual, Total, stored %, bale days; each nutrient line hovers P₂O₅ / K₂O only', () => {
    const row = map.byLocation.get('P4');
    const lines = importedPopupLines(row, 'imperial');
    expect(lines.map(l => l.text)).toEqual([
      'Net Nutrient Flow:',
      expect.stringMatching(/^Livestock- N [\d.,]+ · P [\d.,]+ · K [\d.,]+ lb\/ac$/),
      expect.stringMatching(/^Net- N \+[\d.,]+ · P \+[\d.,]+ · K \+[\d.,]+ lb\/ac$/),
      'Stored feed: 100% of intake',
      'Bale-grazed: 5 days',
    ]);
    expect(lines.map(l => l.text).join('\n')).not.toMatch(/Leftover hay NPK|not in the shading|Total-/);
    expect(lines[0].title).toBeUndefined();
    for (const line of [lines[1], lines[2]]) {
      expect(line.title).toMatch(/P₂O₅/);
      expect(line.title).not.toMatch(/N [\d.,]+ \/ P/);
    }
    expect(importedValueHover({ eligible: false })).toBeNull();
  });

  it('popup states: partial suffix, No data, No acreage total, ineligible, one day, feed check', () => {
    const row = map.byLocation.get('P0');
    expect(importedPopupLines(row, 'imperial').find(l => l.text.startsWith('Bale-grazed:')).text).toBe('Bale-grazed: 1 day');
    const partial = importedPopupLines({ ...row, partial: true, livestockLinePartial: true, netPartial: true }, 'imperial');
    expect(partial[1].text).toMatch(/ \(partial\)$/);
    expect(partial.find(l => l.text.startsWith('Net-')).text).toMatch(/ \(partial\)$/);
    expect(importedPopupLines({ ...row, unknown: true }, 'imperial')[0].text).toBe('Net Nutrient Flow: No data');
    const noAc = importedPopupLines({ ...row, hasArea: false }, 'imperial');
    expect(noAc[0].text).toBe('Net Nutrient Flow:');
    expect(noAc.find(l => l.text.startsWith('Net-')).text).toMatch(/ · No acreage$/);
    expect(noAc[1].text).not.toMatch(/No acreage/);
    expect(importedPopupLines({ eligible: false }, 'imperial')).toEqual([{ text: 'Not a pasture or mixed-use paddock' }]);
    expect(importedPopupLines({ ...row, feedCheckNeeded: true }, 'imperial').at(-1).text).toBe('Feed check needed');
  });

  it('metric farms read kg/ha', () => {
    expect(importedPopupLines(map.byLocation.get('P4'), 'metric')[1].text).toMatch(/kg\/ha$/);
    expect(importedLegendModel(map, 'metric').unit).toMatch(/\(kg\/ha\)$/);
  });
});

describe('MAP-4 T2 restated (Design ruling R2)', () => {
  /**
   * Synthetic stand-in for the Down East shape: six grazing-only paddocks (little or no stored feed),
   * two with stored feed on grazing days, and four bale-grazed paddocks, one with the most bale days.
   * Each paddock has its own group of 10 head, so the paddocks do not share manure.
   */
  function farm() {
    const locations = [];
    const spec = { events: [], paddockWindows: [], groupWindows: [], feedEntries: [], checks: [] };
    const memberships = [];
    const herd = [];
    const weights = [];
    let n = 0;
    const addPad = (name, { days, flagged, hay = 0 }) => {
      const i = n++;
      locations.push(loc(name));
      const gid = 'grp' + i;
      const close = '2026-10-' + String(1 + days).padStart(2, '0');
      spec.events.push(event('e' + i, close));
      spec.paddockWindows.push(pw('pw' + i, 'e' + i, name, '2026-10-01', close, { noPasture: flagged }));
      spec.groupWindows.push({ ...gw('gw' + i, 'e' + i, '2026-10-01', close), groupId: gid });
      for (let k = 0; k < 10; k++) {
        const aid = 'a' + i + '_' + k;
        herd.push({ id: aid, classId: 'ac1', archived: false, status: 'active' });
        memberships.push({ id: 'm' + aid, animalId: aid, groupId: gid, dateJoined: '2026-01-01', dateLeft: null });
        weights.push({ animalId: aid, weightKg: 453.6, recordedAt: '2026-09-01' });
      }
      if (hay) {
        spec.feedEntries.push(bales('e' + i, name, '2026-10-01', hay));
        spec.checks.push(check('e' + i, name, close, 0, { close: true }));
      }
    };
    for (let i = 0; i < 6; i++) addPad('Grass' + i, { days: 4 + i, flagged: false });
    addPad('Fed1', { days: 10, flagged: false, hay: 1 });
    addPad('Fed2', { days: 10, flagged: false, hay: 2 });
    addPad('BaleShort1', { days: 5, flagged: true });
    addPad('BaleShort2', { days: 5, flagged: true });
    addPad('BaleMid', { days: 6, flagged: true });
    addPad('BaleMost', { days: 17, flagged: true });
    const ctx = { ...ctxOf({ locations, ...spec }), memberships, animals: herd, animalWeightRecords: weights };
    return { locations, ctx };
  }

  it('every paddock with bale days lands in the top two tan bins, and the paddock with the most bale days is darkest', () => {
    const { locations, ctx } = farm();
    const map = computeImportedFertilityMap(locations, ctx, { windowStart: ctx.windowStart, windowEnd: ctx.windowEnd, today: ctx.today });
    expect(map.knownCount).toBe(12);
    const rows = locations.map(l => map.byLocation.get(l.id));
    const bale = rows.filter(r => r.baleDays > 0);
    expect(bale.map(r => r.name).sort()).toEqual(['BaleMid', 'BaleMost', 'BaleShort1', 'BaleShort2']);
    const most = bale.reduce((a, b) => (b.baleDays > a.baleDays ? b : a));
    expect(most.name).toBe('BaleMost');
    const highest = Math.max(...rows.map(r => r.netNpkPerHa));
    expect(most.netNpkPerHa).toBe(highest);
    expect(most.shadeT).toBeGreaterThan(0);
    expect(importedStyle(most, map).fillColor).toMatch(/^#[0-9A-F]{6}$/);
    expect(importedStyle(most, map).color).toBe('#1B5E20');
    expect(importedStyle(most, map).fillOpacity).toBe(0.75);
  });
});

describe('MAP-4 review 4583 pins (tests only)', () => {
  const num = (v) => formatPerArea(v, 'npk', { unitSystem: 'imperial', unitInHeader: true });

  it('M3: the gain end is "+" plus the 95th-percentile scale, one decimal', () => {
    const { locations, ctx } = ladder(10);
    const map = computeImportedFertilityMap(locations, ctx, { windowStart: ctx.windowStart, windowEnd: ctx.windowEnd, today: ctx.today });
    const m = importedLegendModel(map, 'imperial');
    const S = robustScaleS(map);
    expect(m.scaleS).toBe(S);
    expect(m.gain).toBe('+' + num(S));
    expect(m.loss).toBe('\u2212' + num(S));
  });

  it('M5 (R4): leftover hay counts every event on the paddock, as Locations; MAP-3 counts flagged events only', () => {
    // A closed, non-flagged graze on L1 with 2 bales fed and 1 left at the close reading; hay N / P / K % known.
    const spec = {
      events: [event('ev1', '2026-10-11')],
      paddockWindows: [pw('pw-ev1', 'ev1', 'L1', '2026-10-01', '2026-10-11', { noPasture: false })],
      groupWindows: [gw('gw-ev1', 'ev1', '2026-10-01', '2026-10-11')],
      feedEntries: [bales('ev1', 'L1', '2026-10-01', 2)],
      checks: [check('ev1', 'L1', '2026-10-11', 1, { close: true })],
    };
    const ctx = ctxFor(spec);
    const r = computeImportedFertility(L1, ctx);
    const residual = residualCredit('L1', {
      windowStart: ctx.windowStart, windowEnd: ctx.windowEnd, events: ctx.events, feedChecks: ctx.feedChecks,
      feedCheckItems: ctx.feedCheckItems, batches: ctx.batches, feedTypes: ctx.feedTypes, batchNutritionalProfiles: ctx.batchNutritionalProfiles,
    });
    const locationsResidual = residual.nKg + residual.pKg + residual.kKg;
    expect(locationsResidual).toBeGreaterThan(0);
    expect(r.leftoverNpkKg).toBeCloseTo(locationsResidual, 9);
    expect(r.residualNpkKg).toBeCloseTo(locationsResidual, 9);
    expect(r.totalNpkKg).toBeCloseTo(r.importedNpkKg + locationsResidual, 9);
    const m3 = computeBaleNpk(L1, ctx);
    expect(m3.baleDays).toBe(0);
    expect(m3.nKg + m3.pKg + m3.kKg).toBe(0); // MAP-3 Source 2: flagged events only
  });

  it('M11 / M12: Residual shows "—" only when nothing was counted and a reading was skipped, and Total says residual was not counted', () => {
    const row = {
      eligible: true, unknown: false, hasArea: true, areaHectares: 4, partial: false,
      importedNKg: 4, importedPKg: 0, importedKKg: 0,
      residualNKg: 0, residualPKg: 0, residualKKg: 0, residualDash: false,
      totalNKg: 4, totalPKg: 0, totalKKg: 0,
      storedPctOfDmi: 50, baleDays: 0,
    };
    const lines = (over) => importedPopupLines({ ...row, ...over }, 'imperial');
    expect(lines({}).map(l => l.text).join('\n')).not.toMatch(/Residual Feed/);
    expect(lines({}).find(l => l.text.startsWith('Net-')).text).toMatch(/^Net- N \+/);
    const counted = lines({ residualNKg: 8, residualPKg: 0, residualKKg: 0, totalNKg: 12 });
    expect(counted.find(l => l.text.startsWith('Residual')).text).toBe('Residual Feed (Est.)- N ' + num(2) + ' · P 0.0 · K 0.0 lb/ac');
    const skipped = lines({ residualDash: true, residualNKg: null, residualPKg: null, residualKKg: null });
    expect(skipped.find(l => l.text.startsWith('Residual')).text).toBe('Residual Feed (Est.)- \u2014');
    expect(skipped.find(l => l.text.startsWith('Net-')).text).toMatch(/lb\/ac \(residual not counted\)$/);
    expect(skipped.map(l => l.text).join('\n')).not.toMatch(/not in the shading/);
  });

  it('M14: bins and cuts rank paddocks by Total NPK per area, not by total kg', () => {
    // Six paddocks, flagged for 1..6 days, with areas chosen so the total-kg order differs from the per-area order.
    const areas = [1, 8, 2, 10, 3, 12];
    const locations = [];
    const spec = { events: [], paddockWindows: [], groupWindows: [] };
    for (let i = 0; i < 6; i++) {
      const id = 'A' + i;
      locations.push(loc(id, { areaHectares: areas[i] }));
      const close = '2026-10-' + String(2 + i).padStart(2, '0');
      spec.events.push(event('ae' + i, close));
      spec.paddockWindows.push(pw('apw' + i, 'ae' + i, id, '2026-10-01', close));
      spec.groupWindows.push({ ...gw('agw' + i, 'ae' + i, '2026-10-01', close), groupId: 'ag' + i });
    }
    const ctx = ctxOf({ locations, ...spec });
    const map = computeImportedFertilityMap(locations, ctx, { windowStart: ctx.windowStart, windowEnd: ctx.windowEnd, today: ctx.today });
    const rows = locations.map(l => map.byLocation.get(l.id));
    expect(map.knownCount).toBe(6);
    const byArea = [...rows].sort((a, b) => a.totalNpkPerHa - b.totalNpkPerHa).map(r => r.name);
    const byTotal = [...rows].sort((a, b) => a.totalNpkKg - b.totalNpkKg).map(r => r.name);
    expect(byTotal).not.toEqual(byArea);
    const shadeInAreaOrder = byArea.map(n => rows.find(r => r.name === n).shadeT);
    for (let i = 1; i < shadeInAreaOrder.length; i++) expect(shadeInAreaOrder[i]).toBeGreaterThanOrEqual(shadeInAreaOrder[i - 1]);
    expect(map.cuts).toBeNull();
    expect(rows.find(r => r.name === byArea.at(-1)).shadeT).toBeGreaterThan(rows.find(r => r.name === byArea[0]).shadeT);
  });
});
