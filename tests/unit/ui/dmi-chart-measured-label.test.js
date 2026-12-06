/** @file #655 (OI-0295) Part 1: the 3-day DMI chart labels what the feed checks
 * measured, not the calculated need. Covers R1 (labels + helper lines), R2 (scale
 * from the drawn stack), R3 (estimates stay estimates), R4 (`measured: false`),
 * R5 (hover text) and the farm-unit rule. Design brief:
 * session_briefs/FEED_BARS_MEASURED_CONSUMPTION_2026-12-06.md
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { renderDmiChart } from '../../../src/ui/dmi-chart.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import en from '../../../src/i18n/locales/en.json';

const LB = 2.20462262185;
const BAR_H = 120; // non-compact bar height in dmi-chart.js

beforeAll(() => setLocale('en', en));

const noAnimals = (date, label) => ({ date, label, result: { status: 'no_animals' } });
const day = (date, label, result) => ({ date, label, result });
const chartOf = (days, unit = 'metric', opts = {}) => renderDmiChart(days, unit, opts);
const column = (chart, i) => chart.children[0].children[i];
const numberOf = (chart, i) => column(chart, i).children[0].textContent;
const testId = (chart, i, id) => column(chart, i).querySelector(`[data-testid="${id}"]`);
const stackOf = (col) => [...col.children].find((c) => c.style?.flexDirection === 'column');
const segHeights = (col) => [...stackOf(col).children].map((c) => Number.parseFloat(c.style.height));
const stackHeight = (col) => segHeights(col).reduce((a, b) => a + b, 0);
const PASTURE = /#A5C56B|#C2DB9B|rgb\(\s*165,\s*197,\s*107\s*\)|rgb\(\s*194,\s*219,\s*155\s*\)/i;
const hasPastureSeg = (col) => [...stackOf(col).children]
  .some((c) => PASTURE.test(c.style.background || c.style.backgroundImage || ''));
const STRIPED = /repeating-linear-gradient/;
const isStriped = (col) => [...stackOf(col).children]
  .some((c) => STRIPED.test(c.style.background || c.style.backgroundImage || ''));

describe('R1 measured day label', () => {
  it('stored-only day, hay below need: label = hay eaten, no need number, no pasture segment (acceptance 3)', () => {
    const chart = chartOf([
      day('2026-12-02', 'Wed', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 60, pastureDmiKg: 0, deficitKg: 0 }),
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ]);
    const col = column(chart, 0);
    expect(numberOf(chart, 0)).toBe('60');
    expect(col.textContent).not.toContain('100');
    expect(hasPastureSeg(col)).toBe(false);
    expect(testId(chart, 0, 'dmi-chart-hay-line')).toBeNull();
    expect(testId(chart, 0, 'dmi-chart-over-target')).toBeNull();
    expect(col.textContent).toContain('Actual');
    expect(isStriped(col)).toBe(false);
    // Bar agrees with its own number.
    expect(stackHeight(col)).toBeCloseTo(BAR_H, 6);
  });

  it('grazing day, hay below need: label = hay + implied pasture, `hay N` line, green segment = implied pasture (acceptance 4)', () => {
    const chart = chartOf([
      day('2026-12-02', 'Wed', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 40, pastureDmiKg: 60, deficitKg: 0 }),
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ]);
    const col = column(chart, 0);
    expect(numberOf(chart, 0)).toBe('100');
    expect(testId(chart, 0, 'dmi-chart-hay-line').textContent).toBe('hay 40');
    expect(testId(chart, 0, 'dmi-chart-over-target')).toBeNull();
    expect(segHeights(col)).toEqual([BAR_H * 0.6, BAR_H * 0.4]); // pasture on top of stored
    expect(hasPastureSeg(col)).toBe(true);
    expect(col.textContent).not.toContain('deficit');
  });

  it('grazing day, hay above need: label = hay, pasture 0, `+N over target`, not netted into pasture (acceptance 5)', () => {
    const chart = chartOf([
      day('2026-12-02', 'Wed', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 150, pastureDmiKg: 0, deficitKg: 0 }),
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ]);
    const col = column(chart, 0);
    expect(numberOf(chart, 0)).toBe('150');
    expect(testId(chart, 0, 'dmi-chart-over-target').textContent).toBe('+50 over target');
    expect(testId(chart, 0, 'dmi-chart-hay-line')).toBeNull();
    expect(hasPastureSeg(col)).toBe(false);
    // Neutral tan, not red.
    const color = testId(chart, 0, 'dmi-chart-over-target').style.color;
    expect(color).toContain('tan');
    expect(color).not.toMatch(/E05656|224/i);
  });

  it('pure confinement, hay below need: label = hay, red segment + "+N deficit" unchanged, label excludes the deficit (acceptance 6)', () => {
    const chart = chartOf([
      day('2026-12-02', 'Wed', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 60, pastureDmiKg: 0, deficitKg: 40 }),
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ]);
    const col = column(chart, 0);
    expect(numberOf(chart, 0)).toBe('60');
    expect([...col.querySelectorAll('span')].find((s) => s.textContent.includes('deficit')).textContent).toBe('+40 deficit');
    // Scale = hay + deficit = 100, so deficit (40) sits above hay (60).
    expect(segHeights(col)).toEqual([BAR_H * 0.4, BAR_H * 0.6]);
  });

  it('hay exactly equal to need shows neither helper line', () => {
    const chart = chartOf([
      day('2026-12-02', 'Wed', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 100, pastureDmiKg: 0, deficitKg: 0 }),
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ]);
    expect(testId(chart, 0, 'dmi-chart-hay-line')).toBeNull();
    expect(testId(chart, 0, 'dmi-chart-over-target')).toBeNull();
  });

  it('measured grazing day, stored feed in play, hay eaten 0: shows `hay 0` (Design 2026-12-06 ruling 3)', () => {
    const chart = chartOf([
      { ...day('2026-12-02', 'Wed', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 0, pastureDmiKg: 100, deficitKg: 0 }), storedInPlay: true },
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ]);
    expect(numberOf(chart, 0)).toBe('100');
    expect(testId(chart, 0, 'dmi-chart-hay-line').textContent).toBe('hay 0');
    expect(hasPastureSeg(column(chart, 0))).toBe(true);
  });

  it('measured grazing day with no stored feed in the window: omits the hay line (Design 2026-12-06 ruling 3)', () => {
    const chart = chartOf([
      day('2026-12-02', 'Wed', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 0, pastureDmiKg: 100, deficitKg: 0 }),
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ]);
    expect(numberOf(chart, 0)).toBe('100');
    expect(testId(chart, 0, 'dmi-chart-hay-line')).toBeNull();
    expect(hasPastureSeg(column(chart, 0))).toBe(true);
  });

  it("today's big number follows the same rule when today is measured, and is unchanged when it is an estimate", () => {
    const measuredToday = chartOf([
      noAnimals('2026-12-02', 'Wed'), noAnimals('2026-12-03', 'Thu'),
      day('2026-12-04', 'Fri', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 150, pastureDmiKg: 0, deficitKg: 0 }),
    ]);
    const right = measuredToday.children[1];
    expect(right.textContent).toContain('150');
    expect(right.querySelector('[data-testid="dmi-today-status"]').textContent).toBe('Actual');
    const estimateToday = chartOf([
      noAnimals('2026-12-02', 'Wed'), noAnimals('2026-12-03', 'Thu'),
      day('2026-12-04', 'Fri', { status: 'estimated', totalDmiKg: 100, storedDmiKg: 77, pastureDmiKg: 0, deficitKg: 23 }),
    ]);
    const right2 = estimateToday.children[1];
    expect(right2.textContent).toContain('100');
    expect(right2.querySelector('[data-testid="dmi-today-status"]').textContent).toBe('Forecast');
  });
});

describe('R2 scale comes from the drawn stack', () => {
  it('no bar is taller than the scale and heights are proportional to their numbers', () => {
    const chart = chartOf([
      day('2026-12-02', 'Wed', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 200, pastureDmiKg: 0, deficitKg: 0 }),
      day('2026-12-03', 'Thu', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 100, pastureDmiKg: 0, deficitKg: 0 }),
      day('2026-12-04', 'Fri', { status: 'estimated', totalDmiKg: 100, storedDmiKg: 100, pastureDmiKg: 0, deficitKg: 0 }),
    ]);
    const heights = [0, 1, 2].map((i) => stackHeight(column(chart, i)));
    expect(heights[0]).toBeCloseTo(BAR_H, 6); // the tallest fills the scale exactly
    expect(heights[1]).toBeCloseTo(BAR_H / 2, 6);
    expect(heights[2]).toBeCloseTo(BAR_H / 2, 6);
    for (const h of heights) expect(h).toBeLessThanOrEqual(BAR_H + 1e-9);
  });

  it('is not driven by the calculated need on a measured day (need 1000 does not shrink a 100 bar)', () => {
    const chart = chartOf([
      day('2026-12-02', 'Wed', { status: 'actual', measured: true, totalDmiKg: 1000, storedDmiKg: 100, pastureDmiKg: 0, deficitKg: 0 }),
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ]);
    expect(stackHeight(column(chart, 0))).toBeCloseTo(BAR_H, 6);
  });
});

describe('R3 / R4 estimates stay estimates', () => {
  it('estimated day: label = calculated need, striped, "(est.) · Forecast" (acceptance 7)', () => {
    const chart = chartOf([
      day('2026-12-02', 'Wed', { status: 'estimated', totalDmiKg: 100, storedDmiKg: 100, pastureDmiKg: 0, deficitKg: 0 }),
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ]);
    const col = column(chart, 0);
    expect(numberOf(chart, 0)).toBe('100');
    expect(col.textContent).toContain('(est.) · Forecast');
    expect(col.textContent).not.toContain('Actual');
    expect(isStriped(col)).toBe(true);
    expect(col.dataset.dmiMeasured).toBe('false');
  });

  it("status 'actual' with measured:false draws as an estimate (legacy after-last-check path)", () => {
    const chart = chartOf([
      day('2026-12-02', 'Wed', { status: 'actual', measured: false, totalDmiKg: 100, storedDmiKg: 60, pastureDmiKg: 40, deficitKg: 0 }),
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ]);
    const col = column(chart, 0);
    expect(numberOf(chart, 0)).toBe('100'); // calculated need, not hay
    expect(col.textContent).toContain('(est.) · Forecast');
    expect(col.textContent).not.toContain('Actual');
    expect(isStriped(col)).toBe(true);
    expect(testId(chart, 0, 'dmi-chart-hay-line')).toBeNull();
    expect(col.title).toBe('Calculated estimate: 100 kg (no feed check covers this day yet)');
  });

  it("a caller that omits `measured` behaves as measured = (status === 'actual')", () => {
    const chart = chartOf([
      day('2026-12-02', 'Wed', { status: 'actual', totalDmiKg: 100, storedDmiKg: 150, pastureDmiKg: 0, deficitKg: 0 }),
      day('2026-12-03', 'Thu', { status: 'estimated', totalDmiKg: 100, storedDmiKg: 100, pastureDmiKg: 0, deficitKg: 0 }),
      noAnimals('2026-12-04', 'Fri'),
    ]);
    expect(numberOf(chart, 0)).toBe('150');
    expect(column(chart, 0).textContent).toContain('Actual');
    expect(numberOf(chart, 1)).toBe('100');
    expect(column(chart, 1).textContent).toContain('Forecast');
  });

  it("today status label is Forecast for a non-measured 'actual' today", () => {
    const chart = chartOf([
      noAnimals('2026-12-02', 'Wed'), noAnimals('2026-12-03', 'Thu'),
      day('2026-12-04', 'Fri', { status: 'actual', measured: false, totalDmiKg: 100, storedDmiKg: 100, pastureDmiKg: 0, deficitKg: 0 }),
    ]);
    expect(chart.children[1].querySelector('[data-testid="dmi-today-status"]').textContent).toBe('Forecast');
  });
});

describe('R5 hover text', () => {
  it('measured stored-only day: hay and target, no implied pasture', () => {
    const chart = chartOf([
      day('2026-12-02', 'Wed', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 60, pastureDmiKg: 0, deficitKg: 0 }),
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ]);
    expect(column(chart, 0).title).toBe('Measured from feed checks: hay 60 kg · target 100 kg');
  });

  it('measured grazing day adds implied pasture', () => {
    const chart = chartOf([
      day('2026-12-02', 'Wed', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 40, pastureDmiKg: 60, deficitKg: 0 }),
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ]);
    expect(column(chart, 0).title).toBe('Measured from feed checks: hay 40 kg · target 100 kg · implied pasture 60 kg');
  });

  it('keeps the existing basis-note tooltip on the right-hand label', () => {
    const chart = chartOf([
      { ...day('2026-12-02', 'Wed', { status: 'estimated', totalDmiKg: 100, storedDmiKg: 100, pastureDmiKg: 0, deficitKg: 0 }), basisNote: 'class default 2.5%' },
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ]);
    expect(chart.querySelector('[data-testid="dmi-chart-basis-note"]').title).toBe('class default 2.5%');
  });
});

describe('farm units (acceptance 9)', () => {
  it('imperial: label, hay line, over-target line and hover all go through the farm unit helper', () => {
    const over = chartOf([
      day('2026-12-02', 'Wed', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 150, pastureDmiKg: 0, deficitKg: 0 }),
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ], 'imperial');
    expect(numberOf(over, 0)).toBe(String(Math.round(150 * LB)));
    expect(testId(over, 0, 'dmi-chart-over-target').textContent).toBe(`+${Math.round(50 * LB)} over target`);
    expect(column(over, 0).title).toBe(`Measured from feed checks: hay ${Math.round(150 * LB)} lb · target ${Math.round(100 * LB)} lb`);
    const graze = chartOf([
      day('2026-12-02', 'Wed', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 40, pastureDmiKg: 60, deficitKg: 0 }),
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ], 'imperial');
    expect(testId(graze, 0, 'dmi-chart-hay-line').textContent).toBe(`hay ${Math.round(40 * LB)}`);
  });

  it('metric: same lines in kg', () => {
    const chart = chartOf([
      day('2026-12-02', 'Wed', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 150, pastureDmiKg: 0, deficitKg: 0 }),
      noAnimals('2026-12-03', 'Thu'), noAnimals('2026-12-04', 'Fri'),
    ], 'metric');
    expect(testId(chart, 0, 'dmi-chart-over-target').textContent).toBe('+50 over target');
    expect(column(chart, 0).title).toContain('kg');
  });
});

describe('acceptance 10 identical labels for compact (Home) and full (Event Detail)', () => {
  it('same days give the same labels, helper lines and hover text in both modes', () => {
    const days = [
      day('2026-12-02', 'Wed', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 150, pastureDmiKg: 0, deficitKg: 0 }),
      day('2026-12-03', 'Thu', { status: 'actual', measured: true, totalDmiKg: 100, storedDmiKg: 40, pastureDmiKg: 60, deficitKg: 0 }),
      day('2026-12-04', 'Fri', { status: 'estimated', totalDmiKg: 100, storedDmiKg: 100, pastureDmiKg: 0, deficitKg: 0 }),
    ];
    const compact = chartOf(days, 'imperial', { compact: true });
    const full = chartOf(days, 'imperial', { compact: false });
    for (let i = 0; i < 3; i++) {
      expect(column(compact, i).textContent).toBe(column(full, i).textContent);
      expect(column(compact, i).title).toBe(column(full, i).title);
    }
    expect(compact.children[1].textContent).toBe(full.children[1].textContent);
  });
});
