/**
 * @file OI-0343 — forage-only AUDs (Tim t2396s9529): each day's AUDs = AU-days × the
 * pasture share of that day's intake (1 − s, s = the event-day stored share from the
 * F1 allocation day record, primitive npk.storedShare). Brief
 * session_briefs/OI-0343_FORAGE_ONLY_AUDS_2026-12-14.md §7 tests T1–T12.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import '../../src/calcs/core.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/feed-pools.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/window-helpers.js';
import {
  computeLocationMetrics, buildLocationMetricRows, PENDING_CHECK_AUD_RULE, audStoredShare,
} from '../../src/features/events/rotation-calendar/location-metrics.js';
import {
  computePaddockWindowMetrics, computeEventTotalMetrics, computeEventForageAuds, pastWindowSpan,
} from '../../src/features/events/rotation-calendar/past-window.js';
import { animalUnits, animalUnitDays } from '../../src/calcs/primitives/animal-days.js';
import { getCalcByName } from '../../src/utils/calc-registry.js';
import { calcMetadata } from '../../src/utils/calc-catalog.js';
import { TOOL_VERSION } from '../../src/features/connector/server/config.js';
import { renderPastBlock } from '../../src/features/events/rotation-calendar/past-block.js';
import { setLocale, t } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';

beforeAll(() => setLocale('en', enLocale));

const ROOT = process.cwd();
// 50 head × 545 kg = 60.075 AU (Tim's E1 herd); DMI 2.5 % → need 681.25 kg DM / day.
const AU = (50 * 545) / 453.6;
const NEED = 50 * 545 * 0.025;
const cls = { id: 'ac1', species: 'beef_cattle', dmiPct: 2.5, excretionNRate: 0.145, excretionPRate: 0.041, excretionKRate: 0.136 };
const animals = Array.from({ length: 50 }, (_, i) => ({ id: 'a' + i, classId: 'ac1', archived: false, status: 'active' }));
const memberships = animals.map(a => ({ id: 'm' + a.id, animalId: a.id, groupId: 'g1', dateJoined: '2026-01-01', dateLeft: null }));
const weights = animals.map(a => ({ animalId: a.id, weightKg: 545, recordedAt: '2026-09-01' }));
const A = { id: 'A', name: 'A', type: 'land', landUse: 'pasture', areaHectares: 6 };
const B = { id: 'B', name: 'B', type: 'land', landUse: 'pasture', areaHectares: 4 };
const HAY = { id: 'hay', unit: 'bale', nPct: 1.5, pPct: 0.2, kPct: 1.0, dmPct: 100 };

const pwOf = (id, loc, over = {}) => ({
  id, eventId: 'ev', locationId: loc, dateOpened: '2026-10-01', timeOpened: '00:00',
  dateClosed: '2026-10-02', timeClosed: '00:00', areaPct: 100, ...over,
});
/** One whole day (10-01 00:00 → 10-02 00:00) on the given windows. */
function ctx(over = {}) {
  return {
    windowStart: '2026-10-01', windowEnd: '2026-10-31', today: '2026-11-21',
    events: [{ id: 'ev', dateIn: '2026-10-01', dateOut: '2026-10-02', timeOut: '00:00' }],
    paddockWindows: [pwOf('pwA', 'A')],
    groupWindows: [{
      id: 'gw', eventId: 'ev', groupId: 'g1', animalClassId: 'ac1', dateJoined: '2026-10-01', timeJoined: '00:00',
      dateLeft: '2026-10-02', timeLeft: '00:00', headCount: 50, avgWeightKg: 545,
    }],
    memberships, animals, animalClasses: [cls], animalWeightRecords: weights, locations: [A, B],
    observations: [], feedEntries: [], feedChecks: [], feedCheckItems: [], batches: [], feedTypes: [HAY],
    batchNutritionalProfiles: [],
    ...over,
  };
}
/** Hay fed at the start of the day; with a close reading of 0 left, all of it is eaten that day. */
function hay(kgDm, { close = true, date = '2026-10-01', time = '00:00', weight = kgDm } = {}) {
  return {
    feedEntries: [{
      id: 'fe1', eventId: 'ev', locationId: 'A', date, time, quantity: 1,
      weightPerUnitKgSnapshot: weight, dmPctSnapshot: 100, kind: 'inventory_feeding', feedTypeId: 'hay',
    }],
    feedChecks: close ? [{ id: 'fcC', eventId: 'ev', date: '2026-10-02', time: '00:00', isCloseReading: true }] : [],
    feedCheckItems: close ? [{
      id: 'fciC', feedCheckId: 'fcC', locationId: 'A', feedTypeId: 'hay', batchId: null,
      remainingQuantity: 0, unitSnapshot: 'bale', weightPerUnitKgSnapshot: kgDm, dmPctSnapshot: 100,
    }] : [],
  };
}
const row = (loc, c) => computeLocationMetrics(loc, c);

describe('OI-0343 primitive and registry (§3.8, T10)', () => {
  it('animalUnitDays(au, days, storedShare) = au × days × (1 − storedShare); the default keeps presence AU-days', () => {
    expect(animalUnitDays(60, 14)).toBe(840);
    expect(animalUnitDays(60, 14, 0)).toBe(840);
    expect(animalUnitDays(60, 14, 0.5)).toBe(420);
    expect(animalUnitDays(60, 14, 1)).toBe(0);
  });

  it('ANI-AUD gains an optional storedShare input, the definition, the new formula and npk.storedShare', () => {
    const c = getCalcByName('ANI-AUD');
    expect(c.formula).toBe('auds = au × days × (1 − storedShare)');
    expect(c.description).toContain('Animal-unit days supported by pasture forage; stored-feed share excluded.');
    expect(c.inputs.map(i => i.name)).toEqual(['au', 'days', 'storedShare']);
    expect(c.primitives).toEqual(['animal.au', 'npk.storedShare']);
    expect(c.fn({ au: 60, days: 14 })).toBe(840);
    expect(c.fn(c.example.inputs)).toBe(c.example.output);
    expect(calcMetadata(c).primitives).toContain('npk.storedShare');
  });

  it('the S1 loop calls animalUnitDays with s and no inline (1 − s) copy', () => {
    const src = readFileSync(join(ROOT, 'src/features/events/rotation-calendar/location-metrics.js'), 'utf8');
    expect(src).toMatch(/animalUnitDays\(au, slice\.frac, audDay\.s\)/);
    expect(src).not.toMatch(/\(1\s*-\s*(s|audDay\.s|storedShare)\)/);
    expect(src).toMatch(/storedShareOfDay\(/);
  });
});

describe('OI-0343 forage AUDs on the Locations row (S1)', () => {
  it('T6/A4: a day with no hay keeps its AUDs to the digit', () => {
    const m = row(A, ctx());
    expect(m.auds).toBe(animalUnitDays(animalUnits(50, 545), 1));
    expect(m.auds).toBeCloseTo(AU, 9);
    expect([m.audsKnown, m.audsPartial, m.audsExcludedAuDays]).toEqual([true, false, 0]);
  });

  it('T1/A1 (E1, Tim): hay covers 50% of need → 30.04 AUDs; per area follows', () => {
    const m = row(A, ctx(hay(NEED * 0.5)));
    expect(m.auds).toBeCloseTo(30.04, 2);
    expect(m.auds).toBeCloseTo(AU * 0.5, 9);
    expect(m.audsPerHa).toBeCloseTo(m.auds / 6, 9);
    expect([m.audsKnown, m.audsPartial]).toEqual([true, false]);
  });

  it('T6 (E4): hay over need caps s at 1 → 0 AUDs, known', () => {
    const m = row(A, ctx(hay(NEED * 1.2)));
    expect(m.auds).toBe(0);
    expect([m.audsKnown, m.audsPartial]).toEqual([true, false]);
  });

  it('T2/A2 (E2): a flagged-only stay counts 0, known; still 0 known (not partial) with the hay unknown', () => {
    const flagged = { paddockWindows: [pwOf('pwA', 'A', { noPasture: true })] };
    const known = row(A, ctx({ ...hay(NEED * 0.5), ...flagged }));
    expect(known.auds).toBe(0);
    expect([known.audsKnown, known.audsPartial]).toEqual([true, false]);
    const unknown = row(A, ctx({ ...hay(NEED * 0.5, { close: false }), ...flagged }));
    expect(unknown.auds).toBe(0);
    expect([unknown.audsKnown, unknown.audsPartial, unknown.audsExcludedAuDays]).toEqual([true, false, 0]);
    // The old solo-flagged exception kept the full day.
    expect(row(A, ctx(flagged)).auds).toBe(0);
  });

  it('T4/A2 (Mx1): mixed event → the flagged paddock is 0 and the grazing paddock holds AU-days × (1 − s)', () => {
    const c = ctx({ ...hay(NEED * 0.4), paddockWindows: [pwOf('pwA', 'A'), pwOf('pwB', 'B', { noPasture: true })] });
    const a = row(A, c);
    const b = row(B, c);
    expect(b.auds).toBe(0);
    expect(b.audsKnown).toBe(true);
    expect(a.auds).toBeCloseTo(AU * 0.6, 9);
    expect(a.auds + b.auds).toBeCloseTo(AU * (1 - 0.4), 9);
  });

  it('T5 (E3): two grazing paddocks 0.6 / 0.4 by area, s = 0.25 → 27.0 / 18.0 of 60 AU-days', () => {
    const c = ctx({ ...hay(NEED * 0.25), paddockWindows: [pwOf('pwA', 'A'), pwOf('pwB', 'B')] });
    const a = row(A, c);
    const b = row(B, c);
    expect(a.auds / AU * 60).toBeCloseTo(27.0, 9);
    expect(b.auds / AU * 60).toBeCloseTo(18.0, 9);
    expect(a.auds + b.auds).toBeCloseTo(AU * 0.75, 9);
  });

  it('T5: a sub-move day (B opens at noon, hour-then-area shares) keeps Σ = AU-days × (1 − s)', () => {
    const c = ctx({ ...hay(NEED * 0.25), paddockWindows: [pwOf('pwA', 'A'), pwOf('pwB', 'B', { timeOpened: '12:00' })] });
    const a = row(A, c);
    const b = row(B, c);
    expect(b.auds).toBeGreaterThan(0);
    expect(a.auds).toBeGreaterThan(b.auds);
    expect(a.auds + b.auds).toBeCloseTo(AU * 0.75, 9);
  });

  it('T3/A3: unknown hay → AU-days left out; every day unknown → audsKnown false and —', () => {
    // §13.11: a closed event's delivery with no check counts as eaten, so the unknown hay here is a
    // missing bale weight (a hard unknown), not a pending check.
    const m = row(A, ctx({ ...hay(NEED * 0.5, { close: false, weight: null }), events: [{ id: 'ev', dateIn: '2026-10-01', dateOut: '2026-10-02', timeOut: '00:00' }] }));
    expect(m.auds).toBeNull();
    expect(m.audsKnown).toBe(false);
    expect(m.audsPartial).toBe(false);
    expect(m.audsPerHa).toBeNull();
    expect(m.audsExcludedAuDays).toBeCloseTo(AU, 9);
  });

  it('T3 (Zp): an unknown-hay day is left out while a known day still adds → partial', () => {
    // Two whole days; hay fed on day 2 with no reading → day 2 unknown, day 1 no hay.
    const c = ctx({
      ...hay(NEED * 0.5, { close: false, date: '2026-10-02', weight: null }), // §13.11: a hard unknown (no bale weight)
      events: [{ id: 'ev', dateIn: '2026-10-01', dateOut: '2026-10-03', timeOut: '00:00' }],
      paddockWindows: [pwOf('pwA', 'A', { dateClosed: '2026-10-03' })],
      groupWindows: [{
        id: 'gw', eventId: 'ev', groupId: 'g1', animalClassId: 'ac1', dateJoined: '2026-10-01', timeJoined: '00:00',
        dateLeft: '2026-10-03', timeLeft: '00:00', headCount: 50, avgWeightKg: 545,
      }],
    });
    const m = row(A, c);
    expect([m.audsKnown, m.audsPartial]).toEqual([true, true]);
    expect(m.auds + m.audsExcludedAuDays).toBeCloseTo(AU * 2, 9);
    expect(m.auds).toBeGreaterThan(0);
    expect(m.audsExcludedAuDays).toBeGreaterThan(0);
  });

  it('T8/A4 (Ua): a missing weight adds 0 AU-days and is neither partial nor unknown', () => {
    // Closed zero-weight snapshot (OI-0249 Rt) and no weight records.
    const noWeight = {
      animalWeightRecords: [],
      groupWindows: [{ ...ctx().groupWindows[0], avgWeightKg: 0 }],
    };
    const m = row(A, ctx({ ...hay(NEED * 0.5), ...noWeight }));
    expect(m.auds).toBe(0);
    expect([m.audsKnown, m.audsPartial, m.audsExcludedAuDays]).toEqual([true, false, 0]);
    const noHay = row(A, ctx(noWeight));
    expect([noHay.auds, noHay.audsKnown, noHay.audsPartial]).toEqual([0, true, false]);
  });

  it('A8: NPK and DMI do not move with the AUD change (pinned against the no-hay row)', () => {
    const none = row(A, ctx());
    const half = row(A, ctx(hay(NEED * 0.5)));
    // Manure NPK is presence based: unchanged by stored feed.
    expect(half.nKg).toBeCloseTo(none.nKg, 9);
    expect(half.pKg).toBeCloseTo(none.pKg, 9);
    expect(half.kKg).toBeCloseTo(none.kKg, 9);
    // Pasture DMI is need − hay (OI-0285), as before.
    expect(half.dmiKg).toBeCloseTo(NEED * 0.5, 6);
    expect(none.dmiKg).toBeCloseTo(NEED, 6);
  });
});

describe('OI-0343 §3.5 open event waiting on a feed check (T7)', () => {
  // Open event, hay out on 10-01 and no check since → pendingCheck days.
  const open = (over = {}) => ctx({
    ...hay(NEED * 0.5, { close: false }),
    today: '2026-10-02',
    windowEnd: '2026-10-01',
    events: [{ id: 'ev', dateIn: '2026-10-01', dateOut: null }],
    paddockWindows: [pwOf('pwA', 'A', { dateClosed: null, timeClosed: null })],
    groupWindows: [{
      id: 'gw', eventId: 'ev', groupId: 'g1', animalClassId: 'ac1', dateJoined: '2026-10-01', timeJoined: '00:00',
      dateLeft: null, timeLeft: null, headCount: 50, avgWeightKg: 545,
    }],
    ...over,
  });

  it('ships the default: PENDING_CHECK_AUD_RULE is exclude (★A)', () => {
    expect(PENDING_CHECK_AUD_RULE).toBe('exclude');
  });

  it("'exclude': pending days are left out (— when nothing else is known) with the hay-not-counted note", () => {
    const m = row(A, open());
    expect(m.dmiFeedCheckNeeded).toBe(true);
    expect(m.auds).toBeNull();
    expect(m.audsKnown).toBe(false);
    expect(m.audsHayNotCounted).toBe(true);
    expect(m.audsFeedCheckNeeded).toBe(false);
    expect(m.audsExcludedAuDays).toBeCloseTo(AU, 9);
  });

  it("'estimate' (the Q1 B flip): counted as no stored feed, with the Feed check needed marker", () => {
    const m = row(A, open({ pendingCheckAudRule: 'estimate' }));
    expect(m.auds).toBeCloseTo(AU, 9);
    expect([m.audsKnown, m.audsPartial, m.audsFeedCheckNeeded, m.audsHayNotCounted]).toEqual([true, false, true, false]);
  });

  it('audStoredShare: the rule only changes pending days; a closed event is never pending', () => {
    const isMine = () => true;
    const pendingDay = { kind: 'unknown', pendingCheck: true, hay: 0, pasture: 10, need: 10, flagged: [] };
    expect(audStoredShare(pendingDay, { event: { dateOut: null }, isMine })).toEqual({ s: null, pending: true });
    expect(audStoredShare(pendingDay, { event: { dateOut: null }, isMine, rule: 'estimate' })).toEqual({ s: 0, pending: true });
    expect(audStoredShare(pendingDay, { event: { dateOut: '2026-10-02' }, isMine })).toEqual({ s: null, pending: false });
    expect(audStoredShare(null, { event: {}, isMine })).toEqual({ s: null, pending: false });
    expect(audStoredShare({ kind: 'measured', hay: 3, pasture: 1, need: 4 }, { event: {}, isMine })).toEqual({ s: 0.75, pending: false });
  });
});

describe('OI-0343 cross-surface parity (T9, A5)', () => {
  const twoPaddocks = () => ctx({
    ...hay(NEED * 0.25),
    paddockWindows: [pwOf('pwA', 'A'), pwOf('pwB', 'B')],
  });

  it('Season row = Locations row = Σ past windows = event total = the dashboard event AUDs', () => {
    const c = twoPaddocks();
    const event = c.events[0];
    const rows = buildLocationMetricRows([A, B], c);
    const direct = [row(A, c), row(B, c)];
    expect(rows.map(r => r.auds)).toEqual(direct.map(r => r.auds));
    const locs = new Map([[A.id, A], [B.id, B]]);
    const wins = c.paddockWindows.map(pw => computePaddockWindowMetrics(pw, locs.get(pw.locationId), event,
      pastWindowSpan(pw, event, { today: c.today }), c));
    expect(wins[0].auds).toBeCloseTo(direct[0].auds, 9);
    expect(wins[1].auds).toBeCloseTo(direct[1].auds, 9);
    const total = computeEventTotalMetrics(event, { eventWindows: c.paddockWindows, locationsById: locs, ctx: c, today: c.today });
    expect(total.auds).toBeCloseTo(AU * 0.75, 9);
    expect(total.audsPartial).toBe(false);
    const dash = computeEventForageAuds(event, { eventWindows: c.paddockWindows, locationsById: locs, ctx: c, today: c.today });
    expect(dash.auds).toBeCloseTo(total.auds, 9);
    expect(dash.partial).toBe(false);
  });

  it('the event total is the known sum, partial when a window is unknown or partial', () => {
    const c = twoPaddocks();
    const event = c.events[0];
    const locs = new Map([[A.id, A], [B.id, B]]);
    const fake = (pw) => (pw.id === 'pwA'
      ? { auds: 10, audsPartial: false, dmi: 1, storedFeedOnly: false, raw: {} }
      : { auds: null, audsPartial: false, dmi: 1, storedFeedOnly: false, raw: {} });
    const total = computeEventTotalMetrics(event, {
      eventWindows: c.paddockWindows, locationsById: locs, ctx: c, today: c.today, windowMetrics: fake,
    });
    expect(total.auds).toBe(10);
    expect(total.audsPartial).toBe(true);
    const bothNull = computeEventTotalMetrics(event, {
      eventWindows: c.paddockWindows, locationsById: locs, ctx: c, today: c.today,
      windowMetrics: () => ({ auds: null, audsPartial: false, dmi: 1, storedFeedOnly: false, raw: {} }),
    });
    expect(bothNull.auds).toBeNull();
    expect(bothNull.audsPerHa).toBeNull();
  });

  it('the past block shows "—" for unknown AUDs and marks partial ones', () => {
    const base = {
      leftPx: 0, widthPx: 200, groups: [{ id: 'g', name: 'Herd' }], days: 5, pasturePct: 50, feedPct: 50,
      dmi: 10, headCount: 10, isActive: false, isStripGraze: false, isLinkedSecondary: false, eventId: 'ev', onClickBlock: () => {},
    };
    expect(renderPastBlock({ ...base, auds: 12, audsPartial: true }).textContent).toContain('12 AUDS (partial)');
    expect(renderPastBlock({ ...base, auds: 12 }).textContent).toContain('· 12 AUDS ·');
    expect(renderPastBlock({ ...base, auds: null }).textContent).toContain('· — AUDS ·');
  });

  it('T11: zone parity — the S1 sums need no zone logic (same values under any TZ)', () => {
    const c = twoPaddocks();
    // Run under TZ=UTC and TZ=America/New_York by the suite; the pins above are absolute.
    expect(row(A, c).auds + row(B, c).auds).toBeCloseTo(AU * 0.75, 9);
  });
});

describe('OI-0343 connector (T12)', () => {
  it('calc_catalog carries the new ANI-AUD input and the tool version moves once to 6', () => {
    expect(TOOL_VERSION).toBe('16');
    const meta = calcMetadata(getCalcByName('ANI-AUD'));
    expect(meta.inputs.map(i => i.name)).toContain('storedShare');
    expect(meta.formula).toBe('auds = au × days × (1 − storedShare)');
  });
});

describe('OI-0343 strings (A6)', () => {
  it('the definition sentence and the partial hover are in en.json', () => {
    expect(t('event.detailAudsDefinition')).toBe('Animal-unit days supported by pasture forage; stored-feed share excluded.');
    expect(t('reports.audsDefinition')).toBe(t('event.detailAudsDefinition'));
    expect(t('event.audsPartial')).toBe('Partial: some days had stored feed that could not be measured, so those AU-days are not counted.');
  });
});
