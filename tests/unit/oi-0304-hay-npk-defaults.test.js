/** @file Default hay NPK % (D1–D9) and hay-kind matching. No live farm read. */
import { describe, it, expect, beforeAll } from 'vitest';
import '../../src/calcs/register-all.js';
import { setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';
import { getAllCalcs } from '../../src/utils/calc-registry.js';
import {
  HAY_KIND_ORDER, HAY_NPK_DEFAULTS, hayKindFromName, hayKindFor,
} from '../../src/calcs/primitives/hay-npk-defaults.js';
import { resolveFeedNpkPercents } from '../../src/calcs/primitives/nutrient-pct.js';
import { residualCredit } from '../../src/calcs/primitives/hay-credit.js';
import { computeLocationMetrics, residualNpkNote } from '../../src/features/events/rotation-calendar/location-metrics.js';
import { computeBaleNpk } from '../../src/calcs/bale-npk.js';
import { computeImportedFertility } from '../../src/calcs/imported-fertility.js';
import { P_TO_P2O5, K_TO_K2O } from '../../src/calcs/fertilizer-equivalents.js';
import { loc, ctxOf, closedBaleEvent, hayType } from '../fixtures/bale-grazed-533.js';

beforeAll(() => setLocale('en', enLocale));

const LB_PER_KG = 2.20462;

describe('hay-kind constants and name matching', () => {
  it('the five cited rows are exact, and grain has no row', () => {
    expect(HAY_NPK_DEFAULTS.grass).toEqual({ n: 2.10, p: 0.38, k: 1.98 });
    expect(HAY_NPK_DEFAULTS.mixed).toEqual({ n: 1.84, p: 0.29, k: 1.74 });
    expect(HAY_NPK_DEFAULTS.legume).toEqual({ n: 3.12, p: 0.31, k: 2.18 });
    expect(HAY_NPK_DEFAULTS.peanut).toEqual({ n: 1.82, p: 0.16, k: 1.63 });
    expect(HAY_NPK_DEFAULTS.silage).toEqual({ n: 2.16, p: 0.29, k: 2.19 });
    expect(Object.keys(HAY_NPK_DEFAULTS)).toEqual([...HAY_KIND_ORDER]);
    expect(HAY_NPK_DEFAULTS.grain).toBeUndefined();
  });

  it('species words win, prefix match, and silage only when no species is named', () => {
    const cases = [
      ['Alfalfa/grass mix', 'legume'],
      ['Alfalfa haylage', 'legume'],
      ['Bermuda baleage', 'grass'],
      ['Baleage', 'silage'],
      ['Grass mix', 'grass'],
      ['Alfalfa', 'legume'],
      ['Round Bale- Peanut', 'peanut'],
      ['Mixed grass hay', 'mixed'],
      ['Corn silage', 'silage'],
      ['Round bale- Grass', 'grass'],
      ['Bermudagrass', 'grass'],
      ['Orchardgrass round bale', 'grass'],
      ['Ryegrass round bale', 'grass'],
      ['Peanut/Alfalfa mix', 'legume'],
      ['Haylage', 'silage'],
    ];
    for (const [name, kind] of cases) expect(hayKindFromName(name), name).toBe(kind);
    expect(hayKindFor({ feedType: { name: 'Bale 7', category: 'hay' } })).toEqual({ kind: 'grass', assumed: true });
    expect(hayKindFor({ feedType: { name: 'Corn', category: 'grain' } })).toBeNull();
    expect(hayKindFor({ feedType: { name: 'Supplement 20%', category: 'supplement' } })).toBeNull();
    expect(hayKindFor({ feedType: { name: 'Bale 7', category: 'hay' }, forageType: { name: 'Alfalfa' } }))
      .toEqual({ kind: 'legume', assumed: false });
    expect(hayKindFor({ feedType: { name: 'Corn', category: 'silage' } })).toEqual({ kind: 'silage', assumed: false });
  });
});

describe('D1–D3 resolveFeedNpkPercents and a worked leftover', () => {
  const grass = { id: 'g', name: 'Round bale- Grass', category: 'hay' };
  const peanut = { id: 'p', name: 'Round Bale- Peanut', category: 'hay' };

  it('D1 batch, then feed type, then default, per nutrient', () => {
    const batch = resolveFeedNpkPercents({
      batchId: 'b', feedTypeId: 'g',
      batchNutritionalProfiles: [{ batchId: 'b', nPct: 1.5, testedAt: '2026-01-01' }],
      feedTypes: { g: { ...grass, nPct: 1.8 } },
    });
    expect(batch.n).toBe(1.5);
    expect(batch.sources.n).toBe('tested_batch');
    expect(batch.source).toBe('batch');

    const typed = resolveFeedNpkPercents({
      feedTypeId: 'g', feedTypes: { g: { ...grass, pPct: 0.30 } },
    });
    expect(typed.p).toBe(0.30);
    expect(typed.sources.p).toBe('tested_feed_type');
    expect(typed.sources.n).toBe('default');
    expect(typed.source).toBe('feedType');

    const fallback = resolveFeedNpkPercents({ feedTypeId: 'g', feedTypes: { g: grass } });
    expect(fallback).toMatchObject({
      n: 2.10, p: 0.38, k: 1.98, source: 'default', hayKind: 'grass', kindAssumed: false,
      sources: { n: 'default', p: 'default', k: 'default' },
    });

    const split = resolveFeedNpkPercents({
      batchId: 'b', feedTypeId: 'g',
      batchNutritionalProfiles: [{ batchId: 'b', nPct: 1.5, testedAt: '2026-03-01' }],
      feedTypes: { g: grass },
    });
    expect(split.sources).toEqual({ n: 'tested_batch', p: 'default', k: 'default' });
    expect(split.source).toBe('batch');
    expect(split.p).toBe(0.38);
    expect(split.k).toBe(1.98);
  });

  it('D2 hay kind, including the category fallback and no default for grain', () => {
    expect(resolveFeedNpkPercents({
      feedTypeId: 'a',
      feedTypes: { a: { id: 'a', name: 'Bale 7', category: 'hay', forageTypeId: 'alf' } },
      forageTypes: { alf: { id: 'alf', name: 'Alfalfa' } },
    })).toMatchObject({ hayKind: 'legume', kindAssumed: false, n: 3.12, source: 'default' });
    expect(resolveFeedNpkPercents({ feedTypeId: 'p', feedTypes: { p: peanut } }).hayKind).toBe('peanut');
    expect(resolveFeedNpkPercents({
      feedTypeId: 'm', feedTypes: { m: { id: 'm', name: 'Mixed grass hay', category: 'hay' } },
    }).hayKind).toBe('mixed');
    expect(resolveFeedNpkPercents({
      feedTypeId: 's', feedTypes: { s: { id: 's', name: 'Corn silage', category: 'silage' } },
    })).toMatchObject({ hayKind: 'silage', n: 2.16, kindAssumed: false });
    const assumed = resolveFeedNpkPercents({
      feedTypeId: 'b', feedTypes: { b: { id: 'b', name: 'Bale 7', category: 'hay' } },
    });
    expect(assumed).toMatchObject({ hayKind: 'grass', kindAssumed: true, n: 2.10 });
    const corn = resolveFeedNpkPercents({
      feedTypeId: 'c', feedTypes: { c: { id: 'c', name: 'Corn', category: 'grain' } },
    });
    expect(corn).toMatchObject({ n: null, p: null, k: null, source: null, hayKind: null, kindAssumed: false });
  });

  it('crude protein on a profile is not a shortcut for N', () => {
    const r = resolveFeedNpkPercents({
      batchId: 'b', feedTypeId: 'c',
      batchNutritionalProfiles: [{ batchId: 'b', cpPct: 13.1, testedAt: '2026-01-01' }],
      feedTypes: { c: { id: 'c', name: 'Corn', category: 'grain' } },
    });
    expect(r.n).toBeNull();
    expect(r.sources.n).toBeNull();
  });

  function oneLeftover(feedType) {
    return residualCredit('L1', {
      windowStart: '2026-10-01', windowEnd: '2026-10-31',
      events: [{ id: 'ev', dateOut: '2026-10-11' }],
      feedChecks: [{ id: 'fc', eventId: 'ev', date: '2026-10-11', isCloseReading: true }],
      feedCheckItems: [{
        id: 'i', feedCheckId: 'fc', locationId: 'L1', feedTypeId: feedType.id,
        remainingQuantity: 1, weightPerUnitKgSnapshot: 272.1557, dmPctSnapshot: 90,
      }],
      feedTypes: [feedType],
    });
  }

  it('D3 one bale left: 244.94 kg DM, grass and peanut defaults, tested N overrides', () => {
    const grassLeft = oneLeftover({ id: 'g', name: 'Round bale- Grass', category: 'hay' });
    expect(grassLeft.counted).toBe(1);
    expect(grassLeft.nKg).toBeCloseTo(5.14, 2);
    expect(grassLeft.pKg).toBeCloseTo(0.93, 2);
    expect(grassLeft.kKg).toBeCloseTo(4.85, 2);
    expect(grassLeft.source).toBe('default');
    expect(grassLeft.defaultKinds).toEqual(['grass']);
    const peanutLeft = oneLeftover({ id: 'p', name: 'Round Bale- Peanut', category: 'hay' });
    // 244.94 kg × 1.82% = 4.4579 kg, which is 4.46 at two decimals (the spec text says 4.47).
    expect(peanutLeft.nKg).toBeCloseTo(4.46, 2);
    expect(peanutLeft.pKg).toBeCloseTo(0.39, 2);
    expect(peanutLeft.kKg).toBeCloseTo(3.99, 2);
    const tested = oneLeftover({ id: 'g', name: 'Round bale- Grass', category: 'hay', nPct: 1.5 });
    expect(tested.nKg).toBeCloseTo(3.67, 2);
    expect(tested.source).toBe('mixed');
  });
});

describe('D4 tested feed is unchanged by a name that would otherwise match', () => {
  it('Locations, MAP-3 and MAP-4 NPK match for a tested feed type either way', () => {
    const run = (feedType) => {
      const spec = closedBaleEvent();
      const ctx = ctxOf({ locations: [loc('L1')], ...spec });
      ctx.feedTypes = [feedType];
      const place = loc('L1');
      const metrics = computeLocationMetrics(place, ctx);
      const bale = computeBaleNpk(place, ctx);
      const imported = computeImportedFertility(place, ctx);
      return {
        loc: [metrics.nKg, metrics.pKg, metrics.kKg, metrics.residualNpkSkippedNoPct],
        bale: [bale.nKg, bale.pKg, bale.kKg],
        livestock: [imported.importedNKg, imported.importedPKg, imported.importedKKg, imported.importedNpkKg],
        residual: [imported.residualNKg, imported.residualPKg, imported.residualKKg, imported.residualNpkKg],
        total: [imported.totalNKg, imported.totalPKg, imported.totalKKg, imported.totalNpkKg],
        source: imported.residualSource,
        kinds: imported.residualDefaultKinds,
      };
    };
    const tested = { ...hayType, name: 'Round bale- Grass', category: 'hay' };
    const neutral = { ...hayType, name: 'Round bale', category: 'other' };
    const a = run(tested);
    const b = run(neutral);
    expect(a.loc).toEqual(b.loc);
    expect(a.bale).toEqual(b.bale);
    expect(a.livestock).toEqual(b.livestock);
    expect(a.residual).toEqual(b.residual);
    expect(a.total).toEqual(b.total);
    expect(a.source).toBe('tested_feed_type');
    expect(a.kinds).toEqual([]);
    expect(a.residual[3]).toBeGreaterThan(0);
  });
});

describe('D5 Down East snapshot figures (synthetic, not a live read)', () => {
  // Corrected Q15 list. Leftover DM is back-computed from N lb / 2.10% so the
  // app's 2.20462 lb/kg factor round-trips the listed N.
  const PADDOCKS = [
    ['E-3', 40.0], ['J1-2', 15.8], ['K-5', 11.5], ['J1-1', 11.5], ['G-2', 11.3], ['J3-3', 11.3],
    ['J3-1', 10.4], ['F-3', 5.8], ['E-5', 5.7], ['E-2', 3.5], ['E-4', 2.3], ['E-1', 1.2],
  ];

  function credit(name, nLb, feedType) {
    const dm = (nLb / LB_PER_KG) / 0.0210;
    return residualCredit(name, {
      windowStart: '2026-01-01', windowEnd: '2026-12-10',
      events: [{ id: 'e-' + name, dateOut: '2026-06-01' }],
      feedChecks: [{ id: 'c-' + name, eventId: 'e-' + name, date: '2026-06-01', isCloseReading: true }],
      feedCheckItems: [{
        id: 'i-' + name, feedCheckId: 'c-' + name, locationId: name, feedTypeId: 'ft',
        remainingQuantity: 1, weightPerUnitKgSnapshot: dm, dmPctSnapshot: 100,
      }],
      feedTypes: [feedType],
    });
  }

  it('before is 0 with one skip each; after adds 276.8 lb and E-3 adds 85.0 lb', () => {
    const beforeType = { id: 'ft', name: 'Round bale', category: 'other' };
    const afterType = { id: 'ft', name: 'Round bale- Grass', category: 'hay' };
    let n = 0;
    let p = 0;
    let k = 0;
    for (const [name, nLb] of PADDOCKS) {
      const prior = credit(name, nLb, beforeType);
      expect(prior.nKg + prior.pKg + prior.kKg, name).toBe(0);
      expect(prior.skippedNoPct, name).toBe(1);
      expect(prior.source, name).toBe('none');
      const next = credit(name, nLb, afterType);
      expect(next.skippedNoPct, name).toBe(0);
      expect(next.source, name).toBe('default');
      expect(next.nKg * LB_PER_KG, name).toBeCloseTo(nLb, 5);
      n += next.nKg;
      p += next.pKg;
      k += next.kKg;
    }
    const totalLb = (n + p + k) * LB_PER_KG;
    expect(n * LB_PER_KG).toBeCloseTo(130.3, 5);
    expect(p * LB_PER_KG).toBeCloseTo(23.6, 1);
    expect(k * LB_PER_KG).toBeCloseTo(122.9, 1);
    expect(totalLb).toBeGreaterThan(276.8 - 0.5);
    expect(totalLb).toBeLessThan(276.8 + 0.5);
    const e3 = credit('E-3', 40.0, afterType);
    const e3Lb = (e3.nKg + e3.pKg + e3.kKg) * LB_PER_KG;
    expect(e3.nKg * LB_PER_KG).toBeCloseTo(40.0, 5);
    expect(e3.pKg * LB_PER_KG).toBeCloseTo(7.2, 1);
    expect(e3.kKg * LB_PER_KG).toBeCloseTo(37.7, 1);
    expect(e3Lb).toBeGreaterThan(85.0 - 0.2);
    expect(e3Lb).toBeLessThan(85.0 + 0.2);
    const e2 = credit('E-2', 3.5, afterType);
    const acres = 1.46;
    expect(e2.nKg * LB_PER_KG / acres).toBeCloseTo(2.4, 1);
  });
});

describe('D6–D9 notes, units, and no deferred credit', () => {
  it('D6 a leftover with no weight adds 0 and does not blank a known credit', () => {
    const r = residualCredit('L1', {
      windowStart: '2026-10-01', windowEnd: '2026-10-31',
      events: [{ id: 'ev', dateOut: '2026-10-11' }],
      feedChecks: [{ id: 'fc', eventId: 'ev', date: '2026-10-11', isCloseReading: true }],
      feedCheckItems: [{
        id: 'i', feedCheckId: 'fc', locationId: 'L1', feedTypeId: 'g',
        remainingQuantity: 1, weightPerUnitKgSnapshot: null, dmPctSnapshot: null,
      }],
      feedTypes: [{ id: 'g', name: 'Round bale- Grass', category: 'hay', nPct: 2, pPct: 1, kPct: 3 }],
    });
    expect(r).toMatchObject({ nKg: 0, pKg: 0, kKg: 0, known: true, skippedNoWeightDm: 1, counted: 0, source: 'none' });
  });

  it('D7 the default note, and no note when a test was used', () => {
    expect(residualNpkNote({ residualNpkDefaultKinds: ['silage', 'grass', 'grass'] }))
      .toBe('Leftover hay uses default NPK % (grass hay, baleage / haylage / silage) — no forage test');
    expect(residualNpkNote({
      residualNpkSkippedNoPct: 1,
      residualNpkDefaultKinds: ['peanut'],
    })).toBe('Leftover hay not counted — feed type has no NPK %; Leftover hay uses default NPK % (peanut hay) — no forage test');
    expect(residualNpkNote({ residualNpkSkippedNoPct: 0, residualNpkDefaultKinds: [] })).toBeNull();
  });

  it('D8 defaults are elemental, and the oxide ratios stay 2.291 and 1.205', () => {
    expect(P_TO_P2O5).toBe(2.291);
    expect(K_TO_K2O).toBe(1.205);
    expect(HAY_NPK_DEFAULTS.grass.n).toBeCloseTo(13.10 / 6.25, 2);
  });

  it('D9 no registered calc named NPK-7', () => {
    expect(getAllCalcs().some(c => c.name === 'NPK-7')).toBe(false);
  });
});

describe('a reading with two sources is mixed', () => {
  it('N from the batch and P/K from the default make one leftover mixed', () => {
    const r = residualCredit('L1', {
      windowStart: '2026-10-01', windowEnd: '2026-10-31',
      events: [{ id: 'ev', dateOut: '2026-10-11' }],
      feedChecks: [{ id: 'fc', eventId: 'ev', date: '2026-10-11', isCloseReading: true }],
      feedCheckItems: [{
        id: 'i', feedCheckId: 'fc', locationId: 'L1', batchId: 'b', feedTypeId: 'g',
        remainingQuantity: 1, weightPerUnitKgSnapshot: 100, dmPctSnapshot: 100,
      }],
      batches: [{ id: 'b', feedTypeId: 'g' }],
      feedTypes: [{ id: 'g', name: 'Round bale- Grass', category: 'hay' }],
      batchNutritionalProfiles: [{ batchId: 'b', nPct: 1.5, testedAt: '2026-01-01' }],
    });
    expect(r.source).toBe('mixed');
    expect(r.defaultKinds).toEqual(['grass']);
    expect(r.counted).toBe(1);
  });
});
