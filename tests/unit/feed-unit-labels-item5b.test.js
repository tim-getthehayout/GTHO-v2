/**
 * @file Item #5b — standard feed-unit labels, singular or plural by count.
 * Helper matrix (six units, counts, displayed strings, ratios, forms, legacy
 * spellings, unknown and empty fallbacks) and one rendered assertion per
 * display-site group with a stored "Bale".
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import '../../src/calcs/core.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { feedUnitLabel, feedQuantityLabel } from '../../src/utils/feed-units.js';
import { countLabel, pluralUnit } from '../../src/features/feed/feed-by-location.js';
import { _reset, add } from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FeedTypeEntity from '../../src/entities/feed-type.js';
import * as BatchEntity from '../../src/entities/batch.js';
import { renderFeedScreen } from '../../src/features/feed/index.js';
import { buildFeedTypeRow } from '../../src/features/feed/feed-types-sheet.js';
import { openFeedCheckSheet } from '../../src/features/feed/check.js';
import { readFileSync } from 'node:fs';

beforeAll(() => setLocale('en', en));

const TABLE = [
  ['bale', 'Round bale', 'Round bales'],
  ['sq bale', 'Sq bale', 'Sq bales'],
  ['ton', 'Ton', 'Tons'],
  ['bag', 'Bag', 'Bags'],
  ['lb', 'lb', 'lbs'],
  ['kg', 'kg', 'kg'],
];

describe('feedUnitLabel matrix', () => {
  for (const [unit, one, many] of TABLE) {
    it(`${unit}: no count, 0, 1, 1.5, 20, "1.0"`, () => {
      expect(feedUnitLabel(unit)).toBe(one);
      expect(feedUnitLabel(unit, null)).toBe(one);
      expect(feedUnitLabel(unit, 0)).toBe(many);
      expect(feedUnitLabel(unit, 1)).toBe(one);
      expect(feedUnitLabel(unit, 1.5)).toBe(many);
      expect(feedUnitLabel(unit, 20)).toBe(many);
      expect(feedUnitLabel(unit, '1.0')).toBe(one);
      expect(feedUnitLabel(unit, '1.00')).toBe(one);
      expect(feedUnitLabel(unit, '0.5')).toBe(many);
      expect(feedUnitLabel(unit, -1)).toBe(one);
      expect(feedUnitLabel(unit, -2)).toBe(many);
    });
    it(`${unit}: ratios follow the denominator`, () => {
      expect(feedUnitLabel(unit, '60/100')).toBe(many);
      expect(feedUnitLabel(unit, '1/100')).toBe(many);
      expect(feedUnitLabel(unit, '1/1')).toBe(one);
      expect(feedUnitLabel(unit, '0/1')).toBe(one);
      expect(feedUnitLabel(unit, '0.5/1.5')).toBe(many);
      expect(feedUnitLabel(unit, 100)).toBe(many);
    });
    it(`${unit}: form overrides`, () => {
      expect(feedUnitLabel(unit, 20, { form: 'singular' })).toBe(one);
      expect(feedUnitLabel(unit, 1, { form: 'plural' })).toBe(many);
      expect(feedUnitLabel(unit, null, { form: 'plural' })).toBe(many);
      expect(feedUnitLabel(unit, null, { form: 'singular' })).toBe(one);
    });
  }

  it('quantity labels', () => {
    expect(feedQuantityLabel(20, 'bale')).toBe('20 Round bales');
    expect(feedQuantityLabel(1, 'lb')).toBe('1 lb');
    expect(feedQuantityLabel('1.5', 'ton')).toBe('1.5 Tons');
    expect(feedQuantityLabel('1.0', 'bale')).toBe('1.0 Round bale');
    expect(feedQuantityLabel(2, 'kg')).toBe('2 kg');
  });

  it('legacy spellings fold to the standard label', () => {
    expect(feedUnitLabel('Bale', 2)).toBe('Round bales');
    expect(feedUnitLabel('Bale', 1)).toBe('Round bale');
    expect(feedUnitLabel('bales', 3)).toBe('Round bales');
    expect(feedUnitLabel('round-bale', 1)).toBe('Round bale');
    expect(feedUnitLabel('rb', 2)).toBe('Round bales');
    expect(feedUnitLabel('square-bale', 2)).toBe('Sq bales');
    expect(feedUnitLabel('Sq Bale', 1)).toBe('Sq bale');
    expect(feedUnitLabel('lbs', 1)).toBe('lb');
    expect(feedUnitLabel('lb.', 2)).toBe('lbs');
    expect(feedUnitLabel('lb.', 1)).toBe('lb');
    expect(feedUnitLabel('kgs', 4)).toBe('kg');
  });

  it('unknown and empty fallbacks keep today\'s behaviour', () => {
    expect(feedUnitLabel('tub', 1)).toBe('tub');
    expect(feedUnitLabel('tub', 2)).toBe('tubs');
    expect(feedUnitLabel('tubs', 2)).toBe('tubs');
    expect(feedUnitLabel('tub')).toBe('tub');
    expect(feedUnitLabel('pallet', 3)).toBe('pallets');
    expect(feedUnitLabel('', 1)).toBe('unit');
    expect(feedUnitLabel('', 2)).toBe('units');
    expect(feedUnitLabel(null)).toBe('unit');
    expect(feedUnitLabel(undefined, 0)).toBe('units');
    expect(feedUnitLabel('', null, { form: 'plural' })).toBe('units');
  });

  it('feed-by-location wrappers use the shared helper', () => {
    expect(countLabel(1, 'bale')).toBe('1 Round bale');
    expect(countLabel(60, 'Bale')).toBe('60 Round bales');
    expect(countLabel(0.5, 'bale')).toBe('0.5 Round bales');
    expect(pluralUnit('bale')).toBe('Round bales');
  });
});

const OP = '00000000-0000-4000-8000-0000000000aa';
const FARM = '00000000-0000-4000-8000-0000000000bb';
const FT = '00000000-0000-4000-8000-0000000000f1';
const B1 = '00000000-0000-4000-8000-0000000000b1';

function seed() {
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('feedTypes', FeedTypeEntity.create({ id: FT, operationId: OP, name: 'Hay', category: 'forage', unit: 'Bale' }),
    FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
  add('batches', BatchEntity.create({ id: B1, operationId: OP, feedTypeId: FT, name: 'Hay 2026', unit: 'Bale', quantity: 100, remaining: 60 }),
    BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
}

beforeEach(() => { _reset(); localStorage.clear(); document.body.innerHTML = ''; window.history.replaceState(null, '', '#/feed'); });
afterEach(() => vi.restoreAllMocks());

describe('display-site groups render a stored "Bale" as the standard label', () => {
  it('group A: Feed batch card ratio reads "60/100 Round bales" (denominator rule)', () => {
    seed();
    const c = document.createElement('div');
    document.body.appendChild(c);
    renderFeedScreen(c);
    c.querySelector('[data-testid="feed-view-by-batch"]').click();
    const card = c.querySelector(`[data-testid="feed-batch-${B1}"]`);
    expect(card).toBeTruthy();
    expect(card.textContent).toContain('60/100 Round bales');
    expect(card.textContent).not.toMatch(/60\/100 Bale\b/);
  });

  it('group A: feed type row with no count reads the singular "Round bale"', () => {
    seed();
    const row = buildFeedTypeRow({ id: FT, operationId: OP, name: 'Hay', category: 'forage', unit: 'Bale' }, OP, 'imperial');
    expect(row.textContent).toContain('Round bale');
    expect(row.textContent).not.toContain('Round bales');
  });

  it('group B: the local plural helpers are gone and check.js / delivery.js call the shared helper', () => {
    const check = readFileSync('src/features/feed/check.js', 'utf8');
    const delivery = readFileSync('src/features/feed/delivery.js', 'utf8');
    expect(check).not.toMatch(/function unitLabel\(/);
    expect(delivery).not.toMatch(/function unitLabel\(/);
    expect(check).toContain("feedUnitLabel(batch?.unit, null, { form: 'plural' })");
    expect(delivery).toContain("feedUnitLabel(batch.unit, null, { form: 'plural' })");
    expect(delivery).toContain("feedUnitLabel(batch.unit, null, { form: 'singular' })");
    expect(feedUnitLabel('Bale', null, { form: 'plural' })).toBe('Round bales');
    expect(typeof openFeedCheckSheet).toBe('function');
  });

  it('group C: run-rate, forecast and fill preview use the capitalized standard label', () => {
    const runRate = readFileSync('src/features/feed/run-rate-panel.js', 'utf8');
    const forecast = readFileSync('src/features/feed/stored-forage-forecast-block.js', 'utf8');
    const fill = readFileSync('src/features/feed/stored-feed-fill-preview.js', 'utf8');
    for (const src of [runRate, forecast, fill]) {
      expect(src).toContain('feedUnitLabel');
      expect(src).not.toContain('toLowerCase()');
    }
    expect(feedUnitLabel('bale', null, { form: 'plural' })).toBe('Round bales');
  });
});
