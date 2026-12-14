/**
 * NPK and feed primitives pins (build addendum §6, §8): deposition, slices,
 * area share, feed DM, percents, stored share, prices, and the second pins
 * Design asked for. Every dated pin runs in four device zones (UTC, New York,
 * Berlin, Sydney) with the farm zone fixed per pin.
 */
import { describe, it, expect, afterAll } from 'vitest';
import '../../src/calcs/register-all.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import { withZone, _resetTimeModule, __resetDeviceZoneCacheForTests } from '../../src/calcs/primitives/time.js';
import { crossEventKeepFn, resolveEventCloseTime } from '../../src/calcs/primitives/windows.js';
import { eventDaySlices, windowBasisDate, animalUnits, animalUnitDays } from '../../src/calcs/primitives/animal-days.js';
import { excretion, depositOverDates, eventNpkToDate } from '../../src/calcs/primitives/npk-deposition.js';
import { effectiveAreaHa, stripShare, stripShareForLocation, eventPaddockAreaHa } from '../../src/calcs/primitives/area-share.js';
import { paddockWindowDayShareOf } from '../../src/calcs/primitives/windows.js';
import { dmKg, rowDmKg } from '../../src/calcs/primitives/feed-dm.js';
import { resolveFeedNpkPercents } from '../../src/calcs/primitives/nutrient-pct.js';
import { storedShareOfDay } from '../../src/calcs/primitives/stored-share.js';
import { npkPriceRow, npkValue } from '../../src/calcs/primitives/prices.js';
import { PRIMITIVE_IDS } from '../../src/calcs/primitives/index.js';
import { forEachIntervalDay } from '../../src/calcs/feed-check-plausibility.js';
import { runToolCall } from '../../src/features/connector/server/tools.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DEVICE_ZONES = ['UTC', 'America/New_York', 'Europe/Berlin', 'Australia/Sydney'];
const ORIGINAL_TZ = process.env.TZ;
afterAll(() => {
  process.env.TZ = ORIGINAL_TZ;
  _resetTimeModule();
});

/** Run fn once per device zone with the farm zone fixed. */
function inZones(farmTz, fn) {
  for (const device of DEVICE_ZONES) {
    process.env.TZ = device;
    _resetTimeModule();
    __resetDeviceZoneCacheForTests();
    withZone(farmTz, () => fn(device));
  }
}

const NY = 'America/New_York';

/** FX: one class-less group of head × kg, one paddock window per event. */
function fx({
  eventId = 'e1', dateIn = '2026-03-04', timeIn = null, dateOut = '2026-03-09', timeOut = null,
  joined = dateIn, timeJoined = timeIn, left = dateOut, timeLeft = timeOut, head = 10, kg = 500,
  groupId = 'g1', gwId = 'gw1', pwId = 'pw1', animalPrefix = 'a',
} = {}) {
  const event = { id: eventId, dateIn, timeIn, dateOut, timeOut };
  const animals = [];
  const memberships = [];
  const animalWeightRecords = [];
  for (let i = 0; i < head; i++) {
    const id = animalPrefix + i;
    animals.push({ id, classId: null, active: true });
    memberships.push({ id: 'm' + id, animalId: id, groupId, dateJoined: '2026-01-01', dateLeft: null });
    animalWeightRecords.push({ id: 'w' + id, animalId: id, weightKg: kg, recordedAt: '2026-01-01T12:00:00.000Z', date: '2026-01-01' });
  }
  const gw = { id: gwId, eventId, groupId, dateJoined: joined, timeJoined, dateLeft: left, timeLeft, headCount: head, avgWeightKg: kg };
  const pw = { id: pwId, eventId, locationId: 'loc-' + eventId, dateOpened: dateIn, timeOpened: timeIn, dateClosed: dateOut, timeClosed: timeOut, areaPct: 100 };
  return { event, ctx: { groupWindows: [gw], paddockWindows: [pw], memberships, animals, animalClasses: [], animalWeightRecords } };
}

const sumFrac = (event, ctx, today = '2026-12-01') => {
  let s = 0;
  for (const d of eachDay(event.dateIn, event.dateOut)) {
    for (const sl of eventDaySlices({ event, date: d, today, ctx })) s += sl.frac;
  }
  return s;
};
function eachDay(a, b) {
  const out = [];
  const d = new Date(a + 'T12:00:00Z');
  for (;;) {
    const s = d.toISOString().slice(0, 10);
    out.push(s);
    if (s >= b) break;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

describe('§6.1 deposition', () => {
  it('P-D1 excretion 10 × 500 kg × 1 day at default rates', () => {
    const r = excretion({ headCount: 10, avgWeightKg: 500, days: 1, rates: { n: 0.35, p: 0.08, k: 0.25 } });
    expect(r.nKg).toBeCloseTo(1.75, 6);
    expect(r.pKg).toBeCloseTo(0.40, 6);
    expect(r.kKg).toBeCloseTo(1.25, 6);
  });

  it('P-D1b the NPK-1 registry example is unchanged', () => {
    const out = getCalcByName('NPK-1').fn({ headCount: 50, avgWeightKg: 545, days: 14, excretionNRate: 0.35, excretionPRate: 0.08, excretionKRate: 0.25 });
    expect(out.nKg).toBeCloseTo(133.525, 6);
    expect(out.pKg).toBeCloseTo(30.52, 6);
    expect(out.kKg).toBeCloseTo(95.375, 6);
  });

  const cases = [
    ['P-D2 untimed Mar 4 → Mar 9 (F1)', {}, 5.0, [8.75, 2.0, 6.25]],
    ['P-D3 timed 08:00 → 14:00 (F2)', { timeIn: '08:00', timeOut: '14:00' }, 5.25, [9.1875, 2.10, 6.5625]],
    // Day fractions are rounded to 4 places per day (groupPresenceFractionOnDate), so F4 is 1.8333 days exactly.
    ['P-D4 joined Mar 4 18:00, left Mar 6 14:00 (F4)', { timeJoined: '18:00', left: '2026-03-06', timeLeft: '14:00' }, 1.8333, [3.208275, 0.73332, 2.291625]],
  ];
  for (const [name, opts, days, [n, p, k]] of cases) {
    it(name + ' (P-S1 slices too), four device zones', () => {
      inZones(NY, () => {
        const { event, ctx } = fx(opts);
        const slices = eachDay(event.dateIn, event.dateOut).flatMap(d => eventDaySlices({ event, date: d, today: '2026-12-01', ctx }));
        expect(slices.reduce((s, x) => s + x.frac, 0)).toBeCloseTo(days, 4);
        for (const s of slices) {
          expect(s.known).toBe(true);
          expect(s.headCount).toBe(10);
          expect(s.avgWeightKg).toBe(500);
        }
        const r = eventNpkToDate(event, ctx, { today: '2026-12-01' });
        expect(r.nKg).toBeCloseTo(n, 6);
        expect(r.pKg).toBeCloseTo(p, 6);
        expect(r.kKg).toBeCloseTo(k, 6);
      });
    });
  }

  it('P-D5 / M07 second pin: a same-day handoff keeps 0.5833 + 0.4167 and conserves 1.75 N', () => {
    inZones(NY, () => {
      const a = fx({ eventId: 'E1', dateIn: '2026-03-04', dateOut: '2026-03-06', timeOut: '18:00', gwId: 'gwA', pwId: 'pwA' });
      const b = fx({ eventId: 'E2', dateIn: '2026-03-06', timeIn: '14:00', dateOut: '2026-03-09', gwId: 'gwB', pwId: 'pwB' });
      const ctx = { ...a.ctx, groupWindows: [...a.ctx.groupWindows, ...b.ctx.groupWindows], paddockWindows: [...a.ctx.paddockWindows, ...b.ctx.paddockWindows] };
      const today = '2026-12-01';
      const crossKeep = crossEventKeepFn({ events: [a.event, b.event], paddockWindows: ctx.paddockWindows, groupWindows: ctx.groupWindows, today });
      const day = ['2026-03-06'];
      const e1 = depositOverDates({ event: a.event, dates: day, today, ctx, crossKeep });
      const e2 = depositOverDates({ event: b.event, dates: day, today, ctx, crossKeep });
      // 0.5833 and 0.4167 of the day (4-place day fractions) × 1.75 N.
      expect(e1.nKg).toBeCloseTo(1.020775, 6);
      expect(e2.nKg).toBeCloseTo(0.729225, 6);
      expect(e1.nKg + e2.nKg).toBeCloseTo(1.75, 6);
      // Without the keep (the M07 mutation) the two events overcount the day.
      const raw1 = depositOverDates({ event: a.event, dates: day, today, ctx });
      const raw2 = depositOverDates({ event: b.event, dates: day, today, ctx });
      expect(raw1.nKg + raw2.nKg).toBeGreaterThan(1.75 + 1e-6);
    });
  });

  it('P-D6 two window rows for one group in one event on one day count once', () => {
    inZones(NY, () => {
      const { event, ctx } = fx({ dateIn: '2026-03-01', dateOut: '2026-03-09' });
      const dup = { ...ctx.groupWindows[0], id: 'gw-dup' };
      const ctx2 = { ...ctx, groupWindows: [ctx.groupWindows[0], dup] };
      const r = depositOverDates({ event, dates: ['2026-03-05'], today: '2026-12-01', ctx: ctx2 });
      expect(r.nKg).toBeCloseTo(1.75, 6);
    });
  });

  it('P-D7 per-day rates (and M-A9 head at the window end): N 2.1, not the old 2.4', () => {
    inZones(NY, () => {
      const C1 = { id: 'C1', defaultWeightKg: 500, excretionNRate: 0.30, excretionPRate: 0.06, excretionKRate: 0.20 };
      const C2 = { id: 'C2', defaultWeightKg: 1000, excretionNRate: 0.50, excretionPRate: 0.10, excretionKRate: 0.30 };
      const animals = [{ id: 'a1', classId: 'C1', active: true }, { id: 'a2', classId: 'C1', active: true }, { id: 'a3', classId: 'C2', active: true }];
      const memberships = [
        { id: 'm1', animalId: 'a1', groupId: 'g1', dateJoined: '2026-03-01', dateLeft: null },
        { id: 'm2', animalId: 'a2', groupId: 'g1', dateJoined: '2026-03-01', dateLeft: null },
        { id: 'm3', animalId: 'a3', groupId: 'g1', dateJoined: '2026-03-06', dateLeft: null },
      ];
      const animalWeightRecords = [
        { id: 'w1', animalId: 'a1', weightKg: 500, recordedAt: '2026-03-01T12:00:00.000Z', date: '2026-03-01' },
        { id: 'w2', animalId: 'a2', weightKg: 500, recordedAt: '2026-03-01T12:00:00.000Z', date: '2026-03-01' },
        { id: 'w3', animalId: 'a3', weightKg: 1000, recordedAt: '2026-03-01T12:00:00.000Z', date: '2026-03-01' },
      ];
      const event = { id: 'e1', dateIn: '2026-03-04', dateOut: '2026-03-07' };
      const gw = { id: 'gw1', eventId: 'e1', groupId: 'g1', dateJoined: '2026-03-04', dateLeft: '2026-03-07', headCount: 3, avgWeightKg: 666.67 };
      const pw = { id: 'pw1', eventId: 'e1', locationId: 'L', dateOpened: '2026-03-04', dateClosed: '2026-03-07', areaPct: 100 };
      const ctx = { groupWindows: [gw], paddockWindows: [pw], memberships, animals, animalClasses: [C1, C2], animalWeightRecords };
      const r = eventNpkToDate(event, ctx, { today: '2026-12-01' });
      expect(r.nKg).toBeCloseTo(2.1, 4);
      expect(r.pKg).toBeCloseTo(0.42, 4);
      expect(r.kKg).toBeCloseTo(1.35, 4);
      expect(Math.round(r.nKg * 1e4) / 1e4).not.toBe(2.4);
    });
  });

  it('P-D8 a day with no paddock hours adds nothing; an unknown-weight group adds nothing and is not counted', () => {
    inZones(NY, () => {
      const { event, ctx } = fx();
      const pwShort = { ...ctx.paddockWindows[0], dateClosed: '2026-03-06', timeClosed: '12:00' };
      const r = eventNpkToDate(event, { ...ctx, paddockWindows: [pwShort] }, { today: '2026-12-01' });
      // Mar 4 noon → Mar 6 noon has paddock hours on Mar 4, 5, 6 only: 0.5 + 1 + 1 days.
      expect(r.nKg).toBeCloseTo(1.75 * 2.5, 4);
      const unknown = fx({ kg: 500 });
      unknown.ctx.animalWeightRecords = [];
      unknown.ctx.groupWindows = [{ ...unknown.ctx.groupWindows[0], dateLeft: null, avgWeightKg: null }];
      unknown.event.dateOut = null;
      const u = depositOverDates({ event: unknown.event, dates: ['2026-03-05'], today: '2026-12-01', ctx: unknown.ctx });
      expect(u.nKg).toBe(0);
      expect(u.knownSlices).toBe(0);
    });
  });
});

describe('§6.2 slices and animal-days', () => {
  it('P-S2 unknown weight: slice returned known false, avgWeightKg 0', () => {
    inZones(NY, () => {
      const { event, ctx } = fx({ dateOut: null, left: null });
      ctx.animalWeightRecords = [];
      ctx.groupWindows = [{ ...ctx.groupWindows[0], avgWeightKg: null }];
      const s = eventDaySlices({ event, date: '2026-03-05', today: '2026-12-01', ctx });
      expect(s).toHaveLength(1);
      expect(s[0].known).toBe(false);
      expect(s[0].avgWeightKg).toBe(0);
    });
  });

  it('P-S3 closeTime omitted on a close date = passing resolveEventCloseTime', () => {
    inZones(NY, () => {
      const { event, ctx } = fx({ timeIn: '08:00', timeOut: '14:00' });
      const closeTime = resolveEventCloseTime(event.id, event.dateOut, event.timeOut, ctx);
      const a = eventDaySlices({ event, date: event.dateOut, today: '2026-12-01', ctx });
      const b = eventDaySlices({ event, date: event.dateOut, today: '2026-12-01', ctx, closeTime });
      expect(a.map(s => s.frac)).toEqual(b.map(s => s.frac));
    });
  });

  it('P-S4 / M-A8 windowBasisDate', () => {
    expect(windowBasisDate({ dateLeft: '2026-03-06' }, { dateOut: '2026-03-09' }, '2026-12-01')).toBe('2026-03-06');
    expect(windowBasisDate({ dateLeft: null }, { dateOut: '2026-03-09' }, '2026-12-01')).toBe('2026-03-09');
    expect(windowBasisDate({ dateLeft: null }, { dateOut: null }, '2026-12-01')).toBe('2026-12-01');
  });

  it('P-S5 animalUnits and animalUnitDays', () => {
    const au = animalUnits(10, 500);
    expect(au).toBeCloseTo(11.0229, 4);
    expect(animalUnitDays(au, 2)).toBeCloseTo(22.0459, 4);
  });

  it('P-S6 whole-span presence = Σ per-day fractions (F5 open thru Mar 9; F3 fall-back)', () => {
    inZones(NY, () => {
      const open = fx({ dateOut: null, left: null });
      let s = 0;
      for (const d of eachDay('2026-03-04', '2026-03-09')) for (const sl of eventDaySlices({ event: open.event, date: d, today: '2026-03-09', ctx: open.ctx })) s += sl.frac;
      expect(s).toBeCloseTo(5.5, 4);
      const fb = fx({ dateIn: '2026-10-30', dateOut: '2026-11-03' });
      expect(sumFrac(fb.event, fb.ctx)).toBeCloseTo(4.0, 4);
    });
  });
});

describe('§6.3 area share', () => {
  const locs = { A: { id: 'A', areaHectares: 4 }, B: { id: 'B', areaHectares: 2 } };
  const pair = (date, tA, tB) => [
    { id: 'pa', eventId: 'e', locationId: 'A', dateOpened: '2026-03-01', dateClosed: date, timeClosed: tA, areaPct: 100 },
    { id: 'pb', eventId: 'e', locationId: 'B', dateOpened: date, timeOpened: tB, dateClosed: null, areaPct: 100 },
  ];
  const shareA = (pool, date, extra = {}) => stripShare({ pool, isMine: pw => pw.locationId === 'A', locationsById: locs, day: { date, dateOut: null, closeTime: null, ...extra } });

  it('P-A1 / P-A2 strip move at 14:00 and untimed', () => {
    inZones(NY, () => {
      expect(shareA(pair('2026-03-06', '14:00', '14:00'), '2026-03-06')).toBeCloseTo(0.5833, 4);
      expect(stripShareForLocation(pair('2026-03-06', '14:00', '14:00'), 'B', locs, { date: '2026-03-06' })).toBeCloseTo(0.4167, 4);
      expect(shareA(pair('2026-03-06', null, null), '2026-03-06')).toBeCloseTo(0.5, 4);
    });
  });

  it('P-A3 / P-A3b DST days (New York and Berlin)', () => {
    inZones(NY, () => {
      expect(shareA(pair('2026-03-08', '14:00', '14:00'), '2026-03-08')).toBeCloseTo(13 / 23, 4);
      expect(shareA(pair('2026-11-01', '14:00', '14:00'), '2026-11-01')).toBeCloseTo(15 / 25, 4);
    });
    inZones('Europe/Berlin', () => {
      expect(shareA(pair('2026-03-29', '14:00', '14:00'), '2026-03-29')).toBeCloseTo(0.5652, 4);
      expect(shareA(pair('2026-10-25', '14:00', '14:00'), '2026-10-25')).toBeCloseTo(0.6, 4);
    });
  });

  it('P-A4 / P-A4b / M-A4 areaPct 50 and areaPct 0 (treated as 100 %)', () => {
    const both = (pct) => [
      { id: 'pa', eventId: 'e', locationId: 'A', dateOpened: '2026-03-01', areaPct: pct },
      { id: 'pb', eventId: 'e', locationId: 'B', dateOpened: '2026-03-01', areaPct: 100 },
    ];
    inZones(NY, () => {
      expect(shareA(both(50), '2026-03-05')).toBeCloseTo(0.5, 4);
      expect(shareA(both(0), '2026-03-05')).toBeCloseTo(0.6667, 4);
    });
  });

  it('P-A5 effectiveAreaHa', () => {
    expect(effectiveAreaHa({ locationId: 'A', areaPct: 50 }, locs)).toBe(2);
    expect(effectiveAreaHa({ locationId: 'A', areaPct: null }, locs)).toBe(4);
    expect(effectiveAreaHa({ locationId: 'L', areaPct: 100 }, { L: { areaHa: 3 } })).toBe(3);
    expect(effectiveAreaHa({ locationId: 'Z', areaPct: 100 }, locs)).toBe(0);
    expect(effectiveAreaHa({ locationId: 'A', areaPct: 50 }, new Map([['A', locs.A]]))).toBe(2);
  });

  it('P-A6 no-day form: count rule without area; empty pool 0', () => {
    const pool = [{ locationId: 'X' }, { locationId: 'Y' }];
    expect(stripShare({ pool, isMine: pw => pw.locationId === 'X', locationsById: {} })).toBe(0.5);
    expect(stripShare({ pool: [], isMine: () => true, locationsById: {} })).toBe(0);
  });

  it('P-A7 eventPaddockAreaHa: each paddock once at full area; missing null / skip', () => {
    const pws = [{ locationId: 'A', areaPct: 50 }, { locationId: 'A', areaPct: 50 }, { locationId: 'B', areaPct: 100 }];
    expect(eventPaddockAreaHa(pws, locs)).toBe(6);
    const withBare = [...pws, { locationId: 'Z' }];
    expect(eventPaddockAreaHa(withBare, locs, { missing: 'null' })).toBeNull();
    expect(eventPaddockAreaHa(withBare, locs, { missing: 'skip' })).toBe(6);
  });

  it('M13 second pin: a strip that closes before it opens gets no hours on the day', () => {
    inZones(NY, () => {
      const pool = [
        { id: 'pa', eventId: 'e', locationId: 'A', dateOpened: '2026-03-06', timeOpened: '15:00', dateClosed: '2026-03-06', timeClosed: '09:00', areaPct: 100 },
        { id: 'pb', eventId: 'e', locationId: 'B', dateOpened: '2026-03-01', dateClosed: null, areaPct: 100 },
      ];
      expect(shareA(pool, '2026-03-06')).toBe(0);
    });
  });

  it('M14 second pin: a strip is clamped to the event close on the close day', () => {
    inZones(NY, () => {
      // A open all day, B opens 14:00; the event closes at 12:00 that day, so B never has hours.
      const pool = pair('2026-03-06', '14:00', '14:00').map(pw => (pw.locationId === 'A' ? { ...pw, dateClosed: null, timeClosed: null } : pw));
      expect(shareA(pool, '2026-03-06', { dateOut: '2026-03-06', closeTime: '12:00' })).toBeCloseTo(1, 6);
    });
  });

  it('M18 second pin: the area share is the one share function (stripShare = paddockWindowDayShareOf by effective area)', () => {
    inZones(NY, () => {
      const pool = pair('2026-03-06', '14:00', '14:00');
      const viaOne = paddockWindowDayShareOf(pool, pw => pw.locationId === 'A', '2026-03-06', pw => effectiveAreaHa(pw, locs), { dateOut: null, closeTime: null });
      expect(shareA(pool, '2026-03-06')).toBe(viaOne);
    });
    const src = readFileSync(join(__dirname, '../../src/features/events/rotation-calendar/location-metrics.js'), 'utf8');
    expect(src).toMatch(/stripShare\(/);
    expect(src).not.toMatch(/function\s+acreShare/);
  });
});

describe('§6.4 feed DM, percents, stored share, prices', () => {
  it('P-F1 / P-F2 dmKg', () => {
    expect(dmKg(3, { weight: 500, dmPct: 85 })).toBe(1275);
    expect(dmKg(0, undefined)).toBe(0);
    expect(dmKg(2, { weight: 0, dmPct: 80 })).toBeNull();
    expect(dmKg(2, { weight: 500, dmPct: 101 })).toBeNull();
    expect(dmKg(2, { weight: 500, dmPct: 0 })).toBe(0);
    expect(dmKg(NaN, { weight: 500, dmPct: 80 })).toBeNull();
  });

  it('P-F3 rowDmKg sign and remainingQuantity', () => {
    const row = { quantity: 3, weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85, batchId: 'b' };
    const r = rowDmKg(row, { b: { id: 'b', weightPerUnitKg: 500, dmPct: 85 } }, { sign: -1 });
    expect(r).toBe(-1275);
    const rem = rowDmKg({ remainingQuantity: 2, weightPerUnitKgSnapshot: 500, dmPctSnapshot: 85, batchId: 'b' }, { b: { id: 'b', weightPerUnitKg: 500, dmPct: 85 } });
    expect(rem).toBe(850);
  });

  it('P-F5 the Reports legacy row: weight 1 and dmPct 0 fallbacks', () => {
    expect(dmKg(10, { weight: 1, dmPct: 0 })).toBe(0);
    expect(dmKg(10, { weight: 1, dmPct: 80 })).toBe(8);
  });

  it('P-X1 / P-X2 resolveFeedNpkPercents', () => {
    const feedTypes = { t: { id: 't', nPct: 1, pPct: 0.2, kPct: 1.5 } };
    const profiles = [
      { batchId: 'b', nPct: 2.1, pPct: 0.3, kPct: 1.8, testedAt: '2026-01-01' },
      { batchId: 'b', nPct: 2.5, pPct: 0.4, kPct: 2.0, testedAt: '2026-02-01' },
    ];
    expect(resolveFeedNpkPercents({ batchId: 'b', feedTypeId: 't', batchNutritionalProfiles: profiles.slice(0, 1), feedTypes }))
      .toMatchObject({ n: 2.1, p: 0.3, k: 1.8, source: 'batch' });
    expect(resolveFeedNpkPercents({ batchId: 'b', feedTypeId: 't', batchNutritionalProfiles: profiles, feedTypes }))
      .toMatchObject({ n: 2.5, source: 'batch' });
    expect(resolveFeedNpkPercents({ batchId: 'x', feedTypeId: 't', batchNutritionalProfiles: profiles, feedTypes }))
      .toMatchObject({ n: 1, p: 0.2, k: 1.5, source: 'feedType' });
    expect(resolveFeedNpkPercents({ batchId: 'x', feedTypeId: 'none', batchNutritionalProfiles: [], feedTypes }))
      .toEqual({
        n: null, p: null, k: null, source: null,
        sources: { n: null, p: null, k: null }, hayKind: null, kindAssumed: false,
      });
    expect(resolveFeedNpkPercents({ batchId: 'b', feedTypeId: 't', batchNutritionalProfiles: [{ batchId: 'b', nPct: 2.1, testedAt: '2026-01-01' }], feedTypes }))
      .toMatchObject({ n: 2.1, p: 0.2, k: 1.5, source: 'batch' });
  });

  it('P-T1..P-T5 / M-A6 storedShareOfDay', () => {
    expect(storedShareOfDay({ hay: 300, pasture: 100 })).toEqual({ s: 0.75, state: 'known' });
    expect(storedShareOfDay({ hay: 120, pasture: 0 })).toEqual({ s: 1, state: 'known' });
    expect(storedShareOfDay({ hay: 0, pasture: 0 })).toEqual({ s: 0, state: 'known' });
    expect(storedShareOfDay({ kind: 'unknown', pendingCheck: false })).toEqual({ s: null, state: 'unknown' });
    expect(storedShareOfDay({ kind: 'unknown', pendingCheck: false }, { isFlaggedWindow: true })).toEqual({ s: null, state: 'unknown' });
    expect(storedShareOfDay({ hay: 50, pasture: 50, pendingCheck: true })).toEqual({ s: 0, state: 'pending' });
    expect(storedShareOfDay({ noPastureOnly: true, kind: 'unknown' }, { isFlaggedWindow: true })).toEqual({ s: 1, state: 'known' });
  });

  const rows = [
    { id: 'r1', farmId: 'f', effectiveDate: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', nPricePerKg: 1, pPricePerKg: 1, kPricePerKg: 1 },
    { id: 'r2', farmId: 'f', effectiveDate: '2026-06-01', createdAt: '2026-06-01T00:00:00Z', nPricePerKg: 2, pPricePerKg: 2, kPricePerKg: 2 },
  ];
  it('P-P1 / M-A7 newest row by default; date tie → later createdAt, then larger id', () => {
    expect(npkPriceRow(rows).id).toBe('r2');
    expect(npkPriceRow([...rows].reverse()).id).toBe('r2');
    const tie = [{ ...rows[1], id: 'r3', createdAt: '2026-06-02T00:00:00Z' }, rows[1]];
    expect(npkPriceRow(tie).id).toBe('r3');
    const tie2 = [{ ...rows[1], id: 'r9' }, rows[1]];
    expect(npkPriceRow(tie2).id).toBe('r9');
  });
  it('P-P2 asOf (the Q1 B switch)', () => {
    expect(npkPriceRow(rows, { asOf: '2026-03-01' }).id).toBe('r1');
    expect(npkPriceRow(rows, { asOf: '2025-12-31' }).id).toBe('r1');
  });
  it('P-P3 npkValue', () => {
    expect(npkValue({ nKg: 10, pKg: 2, kKg: 8 }, { n: 1.5, p: 2.2, k: 0.9 })).toBeCloseTo(26.6, 6);
    expect(npkValue({ nKg: 10, pKg: 2, kKg: 8 }, null)).toBeNull();
  });
});

describe('§5.2 / §10 primitives on the catalog', () => {
  it('calc_catalog returns primitives for NPK-1', async () => {
    const db = {
      actorUserId: '00000000-0000-4000-8000-000000000066',
      async rpc(name) {
        return name === 'connector_begin_call' ? {
          call_id: '00000000-0000-4000-8000-000000000078', allowed: true, refusal: null,
          farm: { operation_id: '00000000-0000-4000-8000-000000100001', operation_name: 'Test Farm', farms: [] },
          connection: { id: '00000000-0000-4000-8000-000000000090', kind: 'farm_assistant', label: 'A', client: 'grok_bot', access_level: 'look_only' },
          onboarding_session: null, schema_version: 64,
        } : null;
      },
      async select() { throw new Error('no farm rows'); },
    };
    let cursor;
    let found = null;
    do {
      const out = await runToolCall({ name: 'calc_catalog', args: { intent: 'primitives pin', page_size: 25, ...(cursor ? { cursor } : {}) }, db });
      expect(out.isError).toBe(false);
      const ids = out.envelope.result.calc_ids;
      const i = ids.indexOf('NPK-1');
      if (i >= 0) found = out.envelope.result.calcs[i];
      cursor = out.envelope.result.next_cursor;
    } while (cursor && !found);
    expect(found.primitives).toEqual(['npk.deposition', 'rates.excretion']);
    for (const id of found.primitives) expect(PRIMITIVE_IDS).toContain(id);
  });
});

describe('NPK-3 area edge', () => {
  const npk3 = (windows) => getCalcByName('NPK-3').fn({ windows, totalNKg: 100, totalPKg: 20, totalKKg: 80 });
  it('a window with a NaN area gets 0 and the other takes the whole total', () => {
    const out = npk3([{ durationHours: 24, areaHectares: NaN, areaPct: 100 }, { durationHours: 24, areaHectares: 2, areaPct: 100 }]);
    expect(out[0]).toEqual({ nKg: 0, pKg: 0, kKg: 0 });
    expect(out[1]).toEqual({ nKg: 100, pKg: 20, kKg: 80 });
  });
  it('every area NaN or missing gives zeros, never NaN', () => {
    const out = npk3([{ durationHours: 24, areaHectares: NaN, areaPct: 100 }, { durationHours: 24, areaPct: 50 }]);
    expect(out).toEqual([{ nKg: 0, pKg: 0, kKg: 0 }, { nKg: 0, pKg: 0, kKg: 0 }]);
  });
});

describe('second pins and the zone-sensitive caller', () => {
  it('M05 second pin: a group own timed timeLeft on the event close day cuts its slice', () => {
    inZones(NY, () => {
      const { event, ctx } = fx({ timeIn: '08:00', timeOut: '14:00', timeLeft: '10:00' });
      const s = eventDaySlices({ event, date: event.dateOut, today: '2026-12-01', ctx });
      expect(s).toHaveLength(1);
      expect(s[0].frac).toBeCloseTo(0.4167, 4);
    });
  });

  it('C13 / M7: plausibility day boundaries follow the farm zone (Berlin), not the device zone', () => {
    inZones('Europe/Berlin', () => {
      // 2026-03-10 23:00 → 2026-03-11 01:00 Berlin (UTC+1) = 22:00Z → 00:00Z.
      const from = Date.UTC(2026, 2, 10, 22, 0);
      const to = Date.UTC(2026, 2, 11, 0, 0);
      const days = [];
      forEachIntervalDay(from, to, (date, hours) => days.push([date, Math.round(hours * 1000) / 1000]));
      expect(days).toEqual([['2026-03-10', 1], ['2026-03-11', 1]]);
    });
  });
});
