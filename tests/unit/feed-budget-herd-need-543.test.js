/**
 * #543 — Feed Budget herd need showed "unknown" because events carry no `dateIn` (dropped in
 * migration 028), so `eventOpenOn` saw every event closed and need(d) was 0.
 * Fix: decorate events with the derived start once (farmCtx / demandOptsFromCtx). The herd is the
 * current active animals on the farm; animals not in a group on an event are named, not counted.
 * No migration; synthetic names and ids only.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { _reset, mergeRemote, setSyncAdapter, getAll } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { setUnitSystem } from '../../src/utils/preferences.js';
import * as dates from '../../src/utils/date-utils.js';
import * as Plan from '../../src/entities/stored-feed-plan.js';
import * as PlanRow from '../../src/entities/stored-feed-plan-row.js';
import { openStoredFeedPlanSheet, farmCtx } from '../../src/features/feed/stored-feed-plan-card.js';
import { demandOptsFromCtx, eventsWithStart, createPlanLinePreviewer } from '../../src/features/feed/stored-feed-fill-preview.js';
import { needOnDate } from '../../src/calcs/stored-feed-plan.js';
import { groupWindowsDailyDmiKg } from '../../src/calcs/window-helpers.js';
import '../../src/calcs/core.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/capacity.js';

const OP = '00000000-0000-4000-8000-0000000543a1';
const FARM = '00000000-0000-4000-8000-0000000543a2';
const PLAN = '00000000-0000-4000-8000-0000000543b1';
const TODAY = '2026-12-02';
const PERIOD = { periodStart: '2026-10-01', periodEnd: '2027-09-30' };

const q = id => document.querySelector(`[data-testid="${id}"]`);
const openSheet = () => openStoredFeedPlanSheet(getAll('storedFeedPlans')[0], OP, FARM);
// A line before the events started has no herd yet, so test lines are placed in the current month.
const setPeriod = (start, end) => { q('feed-plan-period-start').value = start; q('feed-plan-period-end').value = end; };
const addLineNow = () => {
  setPeriod('2026-12-01', '2026-12-31');
  q('feed-plan-add-line').click();
  return document.querySelectorAll('[data-testid="feed-plan-line"]').length - 1;
};

/**
 * Seed one farm. `groups` = [{ head, weightKg, dmiPct, eventIdx|null, weighed }]. Each group has its own class
 * (own dmiPct); `eventIdx` picks the event it is placed on (null = animals in no group window).
 * Events never get a `dateIn`; their start is the earliest window date, as in prod.
 */
function seed({ groups, events, extraAnimals = 0, withPlan = true, today = TODAY } = {}) {
  mergeRemote('operations', [{ id: OP, name: 'Op', unitSystem: 'metric' }]);
  setUnitSystem('metric');
  mergeRemote('farms', [{ id: FARM, operationId: OP, name: 'Home' }]);
  mergeRemote('farmSettings', [{ id: 'fs1', farmId: FARM, operationId: OP, seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 9, seasonEndDay: 30 }]);
  mergeRemote('userPreferences', [{ id: 'p1', userId: 'user', activeFarmId: FARM }]);
  mergeRemote('locations', [{ id: 'loc1', operationId: OP, farmId: FARM, name: 'Paddock', type: 'land', areaHectares: 4 }]);
  mergeRemote('events', events.map((e, i) => ({ id: `ev${i}`, operationId: OP, farmId: FARM, dateOut: e.dateOut ?? null })));
  mergeRemote('eventPaddockWindows', events.map((e, i) => ({
    id: `pw${i}`, operationId: OP, eventId: `ev${i}`, locationId: 'loc1', dateOpened: e.start, dateClosed: e.dateOut ?? null, areaPct: 100,
  })));
  const rows = { groups: [], classes: [], animals: [], memberships: [], weights: [], windows: [] };
  groups.forEach((g, gi) => {
    rows.groups.push({ id: `grp${gi}`, operationId: OP, name: `Group ${gi + 1}`, color: '#000' });
    rows.classes.push({ id: `cls${gi}`, operationId: OP, name: `Class ${gi + 1}`, species: 'beef_cattle', role: 'cow', dmiPct: g.dmiPct });
    for (let k = 0; k < g.head; k += 1) {
      const id = `an-${gi}-${k}`;
      rows.animals.push({ id, operationId: OP, classId: `cls${gi}`, sex: 'female', active: true, cullDate: null });
      if (g.eventIdx != null) {
        rows.memberships.push({ id: `m-${id}`, operationId: OP, groupId: `grp${gi}`, animalId: id, dateJoined: '2026-11-01', dateLeft: null });
      }
      if (g.weighed !== false) {
        rows.weights.push({ id: `w-${id}`, operationId: OP, animalId: id, weightKg: g.weightKg, recordedAt: '2026-11-01T12:00:00.000Z', source: 'manual' });
      }
    }
    if (g.eventIdx != null) {
      rows.windows.push({
        id: `gw${gi}`, operationId: OP, eventId: `ev${g.eventIdx}`, groupId: `grp${gi}`,
        dateJoined: events[g.eventIdx].start, dateLeft: events[g.eventIdx].dateOut ?? null,
        // a closed window reads its stored head and weight
        headCount: events[g.eventIdx].dateOut ? g.head : 0, avgWeightKg: events[g.eventIdx].dateOut ? g.weightKg : 0,
      });
    }
  });
  for (let k = 0; k < extraAnimals; k += 1) {
    rows.animals.push({ id: `loose-${k}`, operationId: OP, classId: 'cls0', sex: 'female', active: true, cullDate: null });
    rows.weights.push({ id: `w-loose-${k}`, operationId: OP, animalId: `loose-${k}`, weightKg: 400, recordedAt: '2026-11-01T12:00:00.000Z', source: 'manual' });
  }
  mergeRemote('groups', rows.groups);
  mergeRemote('animalClasses', rows.classes);
  mergeRemote('animals', rows.animals);
  mergeRemote('animalGroupMemberships', rows.memberships);
  mergeRemote('animalWeightRecords', rows.weights);
  mergeRemote('eventGroupWindows', rows.windows);
  if (withPlan) {
    mergeRemote('storedFeedPlans', [Plan.create({ id: PLAN, operationId: OP, farmId: FARM, ...PERIOD })]);
    mergeRemote('storedFeedPlanRows', [PlanRow.create({ id: 'r1', operationId: OP, planId: PLAN, startDate: PERIOD.periodStart, endDate: PERIOD.periodEnd, plannedPct: 100 })]);
  }
  vi.spyOn(dates, 'getLocalTodayStr').mockReturnValue(today);
}

// Down East Beef and Lamb-shaped (synthetic names and ids): 7 groups, 161 head, all weighed, two events.
const SHAPED = [
  { head: 1, weightKg: 771.11, dmiPct: 2, eventIdx: 0 },
  { head: 4, weightKg: 317.52, dmiPct: 2.5, eventIdx: 0 },
  { head: 35, weightKg: 368.45, dmiPct: 2.516, eventIdx: 0 },
  { head: 5, weightKg: 417.3, dmiPct: 2.5, eventIdx: 0 },
  { head: 5, weightKg: 249.48, dmiPct: 2.5, eventIdx: 1 },
  { head: 57, weightKg: 45.36, dmiPct: 3.5, eventIdx: 1 },
  { head: 54, weightKg: 57.12, dmiPct: 2.978, eventIdx: 1 },
];
const SHAPED_EVENTS = [{ start: '2026-11-20' }, { start: '2026-11-23' }];
const SHAPED_NEED = SHAPED.reduce((sum, g) => sum + g.head * g.weightKg * g.dmiPct / 100, 0);

const rawDemandOpts = () => ({
  groupWindows: getAll('eventGroupWindows'), memberships: getAll('animalGroupMemberships'), animals: getAll('animals'),
  animalClasses: getAll('animalClasses'), animalWeightRecords: getAll('animalWeightRecords'), events: getAll('events'), groups: getAll('groups'),
});

beforeEach(() => {
  setLocale('en', en);
  _reset();
  document.body.replaceChildren();
  setSyncAdapter(null);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('#543 events with no dateIn count as open', () => {
  it('an event with no dateIn but a derived start gives need > 0 (the raw events gave 0)', () => {
    seed({ groups: [{ head: 10, weightKg: 500, dmiPct: 2.5, eventIdx: 0 }], events: [{ start: '2026-11-20' }] });
    expect(getAll('events')[0].dateIn).toBeUndefined();
    expect(groupWindowsDailyDmiKg(TODAY, rawDemandOpts())).toBe(0); // the bug
    const need = needOnDate(TODAY, { today: TODAY, demandOpts: demandOptsFromCtx(farmCtx(FARM)) });
    expect(need).toBeCloseTo(10 * 500 * 0.025, 6); // 125 kg DM
  });

  it('the derived start still bounds the event: nothing before it starts or after it closes', () => {
    seed({ groups: [{ head: 10, weightKg: 500, dmiPct: 2.5, eventIdx: 0 }], events: [{ start: '2026-11-20', dateOut: '2026-11-28' }] });
    const demandOpts = demandOptsFromCtx(farmCtx(FARM));
    expect(needOnDate('2026-11-19', { today: TODAY, demandOpts })).toBe(0);
    expect(needOnDate('2026-11-20', { today: TODAY, demandOpts })).toBeGreaterThan(0);
    // Part B (ruling 2): the untimed close day counts to noon, half a day.
    expect(needOnDate('2026-11-28', { today: TODAY, demandOpts })).toBeCloseTo(62.5, 6);
    expect(needOnDate('2026-11-29', { today: TODAY, demandOpts })).toBe(0);
  });

  it('decorates once: the same array comes back, and a stored dateIn is left alone', () => {
    seed({ groups: [{ head: 2, weightKg: 500, dmiPct: 2.5, eventIdx: 0 }], events: [{ start: '2026-11-20' }] });
    const ctx = farmCtx(FARM);
    expect(ctx.events[0].dateIn).toBe('2026-11-20');
    expect(eventsWithStart(ctx)).toBe(ctx.events);
    expect(demandOptsFromCtx(ctx).events).toBe(ctx.events);
    const stored = eventsWithStart({ events: [{ id: 'x', dateIn: '2026-01-05' }], paddockWindows: [], groupWindows: [] });
    expect(stored[0].dateIn).toBe('2026-01-05');
  });
});

describe('#543 regression: Down East Beef and Lamb-shaped farm', () => {
  it('7 groups, 161 head, all weighed, 2 events from Nov 20 and Nov 23, no dateIn: about 637 kg DM today, no hint', () => {
    seed({ groups: SHAPED, events: SHAPED_EVENTS });
    expect(getAll('animals')).toHaveLength(161);
    expect(getAll('groups')).toHaveLength(7);
    expect(getAll('events').every(e => e.dateIn === undefined)).toBe(true);
    const demandOpts = demandOptsFromCtx(farmCtx(FARM));
    const need = needOnDate(TODAY, { today: TODAY, demandOpts });
    expect(need).toBeCloseTo(SHAPED_NEED, 3);
    expect(Math.round(need)).toBe(637);
    expect(needOnDate('2026-11-21', { today: TODAY, demandOpts })).toBeCloseTo(SHAPED.slice(0, 4).reduce((s, g) => s + g.head * g.weightKg * g.dmiPct / 100, 0), 3);
    const previewer = createPlanLinePreviewer({ ctx: farmCtx(FARM), today: TODAY });
    expect(previewer.herdNeedStatus('2026-12-01', '2026-12-31')).toBe('ok');
    expect(previewer.ungroupedAnimalCount()).toBe(0); // N = 0: every animal is in a group on an event
    openSheet();
    expect(q('feed-plan-ungrouped-hint')).toBeNull();
  }, 30000);

  it('Fill from full feed fills every month from the herd need instead of leaving them blank', () => {
    seed({ groups: SHAPED, events: SHAPED_EVENTS });
    openSheet();
    setPeriod('2026-12-01', '2027-02-28');
    q('feed-plan-fill-full-feed').click();
    const dec = [...document.querySelectorAll('[data-testid^="feed-plan-line-amount-"]')].map(i => Number(i.value));
    expect(dec).toHaveLength(3);
    expect(dec.every(v => v > 0)).toBe(true);
    expect([...document.querySelectorAll('[data-testid^="feed-plan-line-need-unknown-"]')].every(h => h.hidden)).toBe(true);
  }, 30000);
});

describe('#543 copy states', () => {
  const hintOf = i => q(`feed-plan-line-need-unknown-${i}`);

  it('(a) no active animals on the farm: "No animals on the farm yet."', () => {
    seed({ groups: [], events: [{ start: '2026-11-20' }] });
    openSheet();
    const i = addLineNow();
    expect(q(`feed-plan-line-amount-${i}`).value).toBe('');
    expect(hintOf(i).hidden).toBe(false);
    expect(hintOf(i).textContent).toBe('No animals on the farm yet.');
    expect(document.body.textContent).not.toMatch(/open events?/i);
  });

  it('(b) animals in a group on an event but none weighed: the existing "unknown (no animal weights yet)" copy', () => {
    seed({ groups: [{ head: 3, weightKg: 0, dmiPct: 2.5, eventIdx: 0, weighed: false }], events: [{ start: '2026-11-20' }] });
    // no weight record and the class has no default weight
    const previewer = createPlanLinePreviewer({ ctx: farmCtx(FARM), today: TODAY });
    expect(previewer.herdNeedStatus('2026-12-01', '2026-12-31')).toBe('no-weights');
    openSheet();
    const i = addLineNow();
    expect(hintOf(i).hidden).toBe(false);
    expect(hintOf(i).textContent).toBe('Herd need is unknown (no animal weights yet), so enter an amount.');
  });

  it('(c) a known need shows no hint and fills the number', () => {
    seed({ groups: [{ head: 10, weightKg: 500, dmiPct: 2.5, eventIdx: 0 }], events: [{ start: '2026-11-20' }] });
    openSheet();
    const i = addLineNow();
    expect(Number(q(`feed-plan-line-amount-${i}`).value)).toBeCloseTo(125, 3);
    expect(hintOf(i).hidden).toBe(true);
    expect(q('feed-plan-ungrouped-hint')).toBeNull();
  });

  it('(d) animals outside a group on an event: the number still shows, plus a plural-aware hint with N', () => {
    seed({ groups: [{ head: 10, weightKg: 500, dmiPct: 2.5, eventIdx: 0 }], events: [{ start: '2026-11-20' }], extraAnimals: 3 });
    const previewer = createPlanLinePreviewer({ ctx: farmCtx(FARM), today: TODAY });
    expect(previewer.ungroupedAnimalCount()).toBe(3);
    openSheet();
    expect(q('feed-plan-ungrouped-hint').textContent)
      .toBe("3 animals aren't in a group on an event and aren't counted — move them to a group to include them.");
    const i = addLineNow();
    expect(Number(q(`feed-plan-line-amount-${i}`).value)).toBeCloseTo(125, 3); // the 10 grouped head only
    expect(hintOf(i).hidden).toBe(true); // not shown as "unknown"
  });

  it('(d) singular: one animal outside a group', () => {
    seed({ groups: [{ head: 10, weightKg: 500, dmiPct: 2.5, eventIdx: 0 }], events: [{ start: '2026-11-20' }], extraAnimals: 1 });
    openSheet();
    expect(q('feed-plan-ungrouped-hint').textContent)
      .toBe("1 animal isn't in a group on an event and isn't counted — move it to a group to include it.");
  });

  it('(d) a culled or inactive animal is not counted as ungrouped', () => {
    seed({ groups: [{ head: 10, weightKg: 500, dmiPct: 2.5, eventIdx: 0 }], events: [{ start: '2026-11-20' }], extraAnimals: 2 });
    mergeRemote('animals', [
      { ...getAll('animals').find(a => a.id === 'loose-0'), cullDate: '2026-11-25' },
      { ...getAll('animals').find(a => a.id === 'loose-1'), active: false },
    ]);
    expect(createPlanLinePreviewer({ ctx: farmCtx(FARM), today: TODAY }).ungroupedAnimalCount()).toBe(0);
  });

  it('(d) edge: active animals but none in a group on an event: need is 0, not "unknown"; the amount stays blank and the hint names them', () => {
    seed({ groups: [{ head: 4, weightKg: 500, dmiPct: 2.5, eventIdx: null }], events: [{ start: '2026-11-20' }] });
    const previewer = createPlanLinePreviewer({ ctx: farmCtx(FARM), today: TODAY });
    expect(previewer.herdNeedStatus('2026-12-01', '2026-12-31')).toBe('ungrouped');
    expect(previewer.ungroupedAnimalCount()).toBe(4);
    openSheet();
    const i = addLineNow();
    expect(q(`feed-plan-line-amount-${i}`).value).toBe(''); // blank, never 0
    expect(hintOf(i).hidden).toBe(true); // not the "unknown" copy
    expect(q('feed-plan-ungrouped-hint').textContent).toContain('4 animals aren\'t in a group on an event');
  });
});
