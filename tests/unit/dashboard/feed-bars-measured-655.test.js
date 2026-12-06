/** @file #655 (OI-0295) Part 1 on the real Home card: J3-3 fixture (event 68bc35e1)
 * viewed on Dec 4 and Dec 6, R6 zero-days line, Home/Event Detail parity.
 * Design brief: session_briefs/FEED_BARS_MEASURED_CONSUMPTION_2026-12-06.md
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '../../../src/calcs/core.js';
import '../../../src/calcs/feed-forage.js';
import { getCalcByName } from '../../../src/utils/calc-registry.js';
import { buildLocationCard } from '../../../src/features/dashboard/index.js';
import { computeDmi8Days, buildDmi8ChartContext, storedFeedInPlayOnDay } from '../../../src/features/events/dmi-chart-context.js';
import { renderDmiChart } from '../../../src/ui/dmi-chart.js';
import { OP, FARM, EVT, LOC, BATCH, seedJ33 } from '../helpers/j3-3-655-store.js';
import * as FeedCheckEntity from '../../../src/entities/event-feed-check.js';
import * as FeedCheckItemEntity from '../../../src/entities/event-feed-check-item.js';
import { add, getAll, getById, remove, update } from '../../../src/data/store.js';
import * as BatchEntity from '../../../src/entities/batch.js';

const LB = 2.20462262185;

function card() {
  return buildLocationCard(getById('events', EVT), OP, FARM, 'imperial');
}
const bar = (root, date) => root.querySelector(`[data-dmi-date="${date}"]`);
const label = (root, date) => bar(root, date).children[0].textContent;

describe('#655 J3-3 on the Home card', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('viewed on Dec 4: Dec 2 / Dec 3 read 1,928 / 1,951 lb (not 1,089), Dec 4 reads 1,089 (est.) (acceptance 1)', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    const el = card();
    expect(label(el, '2026-12-02')).toBe('1,928');
    expect(label(el, '2026-12-03')).toBe('1,951');
    expect(label(el, '2026-12-04')).toBe('1,089');
    expect(bar(el, '2026-12-02').textContent).toContain('Actual');
    expect(bar(el, '2026-12-03').textContent).toContain('Actual');
    expect(bar(el, '2026-12-04').textContent).toContain('(est.) · Forecast');
    expect(bar(el, '2026-12-02').dataset.dmiMeasured).toBe('true');
    expect(bar(el, '2026-12-04').dataset.dmiMeasured).toBe('false');
    // Hay above the 1,089 target: neutral line, not a bigger label.
    const over2 = bar(el, '2026-12-02').querySelector('[data-testid="dmi-chart-over-target"]');
    expect(over2.textContent).toMatch(/^\+83[89] over target$/); // 1,928 - 1,089, rounded from kg
    expect(bar(el, '2026-12-02').title).toMatch(/^Measured from feed checks: hay 1,928 lb · target 1,089 lb$/);
    expect(bar(el, '2026-12-04').title).toBe('Calculated estimate: 1,089 lb (no feed check covers this day yet)');
    // No bar is taller than its number: heights are proportional to the labels.
    const heightOf = (date) => [...bar(el, date).children]
      .find((c) => c.style?.flexDirection === 'column').children;
    const total = (date) => [...heightOf(date)].reduce((s, c) => s + Number.parseFloat(c.style.height), 0);
    expect(total('2026-12-03')).toBeCloseTo(80, 6); // compact scale: tallest = 1,951 fills the 80px bar
    expect(total('2026-12-02')).toBeCloseTo(80 * 1928 / 1951, 1);
    expect(total('2026-12-04')).toBeCloseTo(80 * 1089 / 1951, 1);
  });

  it('Home and Event Detail show identical labels for the same event and date (acceptance 10)', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    const home = card();
    const days = computeDmi8Days(getById('events', EVT), getCalcByName('DMI-8'), { today: '2026-12-04' });
    const detail = renderDmiChart(days, 'imperial', {});
    for (const date of ['2026-12-02', '2026-12-03', '2026-12-04']) {
      expect(bar(detail, date).textContent).toBe(bar(home, date).textContent);
      expect(bar(detail, date).title).toBe(bar(home, date).title);
    }
  });

  it('viewed on Dec 6: three estimate bars, today keeps "+223 deficit", R6 zero line shown (acceptance 2)', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 6, 15, 0));
    const el = card();
    for (const date of ['2026-12-04', '2026-12-05', '2026-12-06']) {
      expect(bar(el, date).dataset.dmiMeasured).toBe('false');
      expect(bar(el, date).textContent).toContain('(est.) · Forecast');
      expect(bar(el, date).textContent).not.toContain('Actual');
      expect(label(el, date)).toBe('1,089');
    }
    expect(bar(el, '2026-12-06').textContent).toMatch(/\+22[23] deficit/);
    const line = el.querySelector(`[data-testid="dashboard-feed-depleted-${EVT}"]`);
    expect(line).not.toBeNull();
    expect(line.textContent).toContain('Stored feed projected out · ~0.00 days after today');
    expect(line.textContent).toContain('end-of-today daily-model estimate');
    // Amber, not the green capacity colour.
    expect(line.querySelector('.event-feed-remaining-line').style.color).toContain('amber');
    // Not the capacity line (that gate stays closed) and not the confinement line.
    expect(el.querySelector(`[data-testid="dashboard-capacity-${EVT}"]`)).toBeNull();
  });
});

describe('#655 R6 zero-days line gating (acceptance 11)', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('absent while days remain (Dec 4 evening, stored feed left)', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    const el = card();
    expect(bar(el, '2026-12-04')).not.toBeNull(); // the card really rendered the chart
    expect(el.querySelector(`[data-testid="dashboard-feed-depleted-${EVT}"]`)).toBeNull();
    expect(el.textContent).not.toContain('Stored feed projected out');
  });

  it('absent when the event has no stored feed', () => {
    seedJ33({ withFeed: false });
    vi.setSystemTime(new Date(2026, 11, 6, 15, 0));
    const el = card();
    expect(bar(el, '2026-12-06')).not.toBeNull();
    expect(el.querySelector(`[data-testid="dashboard-feed-depleted-${EVT}"]`)).toBeNull();
    expect(el.textContent).not.toContain('Stored feed projected out');
  });
});

describe('#655 units (acceptance 9)', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('metric farm: bar label, hay line and hover are in kg', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    const el = buildLocationCard(getById('events', EVT), OP, FARM, 'metric');
    const kg = (lb) => Math.round(lb / LB);
    expect(Number(label(el, '2026-12-02').replace(/,/g, ''))).toBeGreaterThan(800); // ≈ 875 kg, not 1,928
    expect(Number(label(el, '2026-12-02').replace(/,/g, ''))).toBeLessThan(kg(1928) + 2);
    expect(bar(el, '2026-12-02').title).toContain(' kg');
    expect(bar(el, '2026-12-02').title).not.toContain(' lb');
  });
});

describe('#655 R7 measured run-out line on the Home card (acceptance 12-14, 17)', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });
  const runout = (el) => el.querySelector(`[data-testid="dashboard-feed-runout-${EVT}"]`);

  it('J3-3 on the morning of Dec 6: already-past line, calculated days stay 0 (R6 line unchanged)', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 6, 8, 30));
    const el = card();
    expect(runout(el).textContent).toBe('Ran out about Sun Dec 6 at that rate · feed check needed');
    expect(runout(el).dataset.amber).toBe('true');
    // Not the calculated caption; the calculated line is the unchanged R6 zero.
    expect(runout(el).textContent).not.toContain('end-of-today daily-model estimate');
    expect(el.querySelector(`[data-testid="dashboard-feed-depleted-${EVT}"]`).textContent)
      .toContain('~0.00 days after today');
  });

  it('J3-3 on Dec 4 afternoon: future wording with the measured rate and over-target %, after the calculated line', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    const el = card();
    expect(runout(el).textContent).toMatch(/^At the rate your last checks show \(1,99\d lb\/day, 83% over target\) the hay runs out about Sun Dec 6$/);
    // Placed after the capacity line (calculated days unchanged and still shown).
    const capacity = el.querySelector(`[data-testid="dashboard-capacity-${EVT}"]`);
    expect(capacity).not.toBeNull();
    expect(capacity.compareDocumentPosition(runout(el)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('metric farm: rate in kg/day', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    const el = buildLocationCard(getById('events', EVT), OP, FARM, 'metric');
    expect(runout(el).textContent).toMatch(/\(90\d kg\/day, 83% over target\)/);
  });

  it('hay within 10% of target: hidden, calculated days unchanged', () => {
    seedJ33({ animals: 100 }); // doubles the target: measured ~1,997 lb vs ~2,178 lb
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    const el = card();
    expect(bar(el, '2026-12-04')).not.toBeNull();
    expect(runout(el)).toBeNull();
  });

  it('grazing event: hidden', () => {
    seedJ33({ grazing: true });
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    const el = card();
    expect(el.textContent).toContain('DMI \u2014 LAST 3 DAYS');
    expect(runout(el)).toBeNull();
  });

  it('no stored feed / no check: hidden', () => {
    seedJ33({ withFeed: false });
    vi.setSystemTime(new Date(2026, 11, 6, 8, 30));
    const el = card();
    expect(bar(el, '2026-12-06')).not.toBeNull();
    expect(runout(el)).toBeNull();
  });
});

describe('#655 hay N stored-in-play flag from computeDmi8Days (Design ruling 3)', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('measured hay span: storedInPlay is true even if we only ask the helper', () => {
    seedJ33({ grazing: true });
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    const ctx = buildDmi8ChartContext(EVT);
    expect(storedFeedInPlayOnDay(ctx, '2026-12-02')).toBe(true);
    expect(storedFeedInPlayOnDay(ctx, '2026-12-03')).toBe(true);
    const days = computeDmi8Days(getById('events', EVT), getCalcByName('DMI-8'), { today: '2026-12-04' });
    const d2 = days.find((d) => d.date === '2026-12-02');
    expect(d2.storedInPlay).toBe(true);
  });

  it('no stored feed on the event: storedInPlay is false (pure pasture / no hay window)', () => {
    seedJ33({ withFeed: false, grazing: true });
    vi.setSystemTime(new Date(2026, 11, 4, 16, 0));
    const ctx = buildDmi8ChartContext(EVT);
    expect(storedFeedInPlayOnDay(ctx, '2026-12-02')).toBe(false);
    const days = computeDmi8Days(getById('events', EVT), getCalcByName('DMI-8'), { today: '2026-12-04' });
    expect(days.every((d) => d.storedInPlay === false)).toBe(true);
  });
});

describe('#655 R6 mixed event with missing forage (Design ruling 4)', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });
  const depleted = (el) => el.querySelector(`[data-testid="dashboard-feed-depleted-${EVT}"]`);

  it('grazing / mixed, forage data missing, hay projected out: "pasture not measured", no ~0.00 days figure', () => {
    seedJ33({ grazing: true });
    // A later empty check so on-hand stored is 0 even without a DMI-8 walk
    // (missing forage type/height makes DMI-8 return no_pasture_data, so the
    // card cannot use the projected residual).
    const empty = FeedCheckEntity.create({
      operationId: OP, eventId: EVT, date: '2026-12-05', time: '12:00', isCloseReading: false,
    });
    add('eventFeedChecks', empty, FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
    add('eventFeedCheckItems', FeedCheckItemEntity.create({
      operationId: OP, feedCheckId: empty.id, batchId: BATCH, locationId: LOC, remainingQuantity: 0,
    }), FeedCheckItemEntity.validate, FeedCheckItemEntity.toSupabaseShape, 'event_feed_check_items');
    vi.setSystemTime(new Date(2026, 11, 6, 8, 30));
    const el = card();
    expect(depleted(el)).not.toBeNull();
    expect(depleted(el).querySelector('.event-feed-remaining-line').textContent)
      .toBe('Stored feed projected out · pasture not measured');
    expect(depleted(el).textContent).not.toContain('~0.00 days after today');
    expect(depleted(el).textContent).toContain('end-of-today daily-model estimate');
  });

  it('no_pasture stored-only event keeps the ~0.00 days wording', () => {
    seedJ33();
    vi.setSystemTime(new Date(2026, 11, 6, 8, 30));
    const el = card();
    expect(depleted(el).textContent).toContain('Stored feed projected out · ~0.00 days after today');
    expect(depleted(el).textContent).not.toContain('pasture not measured');
  });

  it('mixed, forage missing, no feed check: does not show the pasture-not-measured line (comment 3880)', () => {
    seedJ33({ grazing: true });
    for (const item of getAll('eventFeedCheckItems')) remove('eventFeedCheckItems', item.id, 'event_feed_check_items');
    for (const check of getAll('eventFeedChecks')) remove('eventFeedChecks', check.id, 'event_feed_checks');
    vi.setSystemTime(new Date(2026, 11, 6, 8, 30));
    const el = card();
    expect(depleted(el)).toBeNull();
    expect(el.textContent).not.toContain('pasture not measured');
    expect(el.textContent).not.toContain('~0.00 days after today');
  });

  it('mixed, forage missing, latest check has no weight per unit: does not show the line (comment 3880)', () => {
    seedJ33({ grazing: true });
    const empty = FeedCheckEntity.create({
      operationId: OP, eventId: EVT, date: '2026-12-05', time: '12:00', isCloseReading: false,
    });
    add('eventFeedChecks', empty, FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
    add('eventFeedCheckItems', FeedCheckItemEntity.create({
      operationId: OP, feedCheckId: empty.id, batchId: BATCH, locationId: LOC, remainingQuantity: 0,
    }), FeedCheckItemEntity.validate, FeedCheckItemEntity.toSupabaseShape, 'event_feed_check_items');
    update('batches', BATCH, { weightPerUnitKg: null }, BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
    vi.setSystemTime(new Date(2026, 11, 6, 8, 30));
    const el = card();
    expect(depleted(el)).toBeNull();
    expect(el.textContent).not.toContain('pasture not measured');
    expect(el.textContent).not.toContain('~0.00 days after today');
  });
});
