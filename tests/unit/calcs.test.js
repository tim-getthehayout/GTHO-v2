/** @file Calculation engine tests — verify all registered formulas */
import { describe, it, expect, beforeAll } from 'vitest';
import { getAllCalcs, getCalcByName, _clearRegistry } from '../../src/utils/calc-registry.js';

// Import to trigger registration
import '../../src/calcs/core.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/lactation.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/capacity.js';
import '../../src/calcs/survey-bale-ring.js';
import '../../src/calcs/feed-run-rate.js';
import '../../src/calcs/feed-check-plausibility.js';
import '../../src/calcs/map-heat.js';
import '../../src/calcs/bale-grazed.js';
import '../../src/calcs/bale-npk.js';

describe('calculation engine', () => {
  it('registers 50 formulas', () => {
    // OI-0157-B1: ANI-AU / ANI-AUD / ANI-ADA bumped the count from 39 → 42; FED-6 (feed run rate) → 43; DMI-9 (implied pasture) → 44; FED-7 → 45; MAP-1 (#526) → 46; MAP-2 (#533) → 47; MAP-3 (#533 Part D) → 48; Lactation status (#612) → 49; FED-27 (hay prorated by demand at close) → 50.
    const calcs = getAllCalcs();
    expect(calcs.length).toBe(50);
  });

  it('has formulas in all expected categories', () => {
    const calcs = getAllCalcs();
    const categories = [...new Set(calcs.map(c => c.category))].sort();
    expect(categories).toContain('npk');
    expect(categories).toContain('animal');
    expect(categories).toContain('time');
    expect(categories).toContain('unit');
    expect(categories).toContain('dmi');
    expect(categories).toContain('forage');
    expect(categories).toContain('cost');
    expect(categories).toContain('feed');
    expect(categories).toContain('recovery');
    expect(categories).toContain('survey');
    expect(categories).toContain('capacity');
    expect(categories).toContain('map');
  });

  // Core tier
  describe('NPK-1: Excretion', () => {
    it('calculates correctly with example data', () => {
      const calc = getCalcByName('NPK-1');
      const result = calc.fn({
        headCount: 50, avgWeightKg: 545, days: 14,
        excretionNRate: 0.35, excretionPRate: 0.08, excretionKRate: 0.25,
      });
      // 50 × 0.545 × 14 = 381.5 × NRCS beef-cow rates (#459)
      expect(result.nKg).toBeCloseTo(133.525, 6);
      expect(result.pKg).toBeCloseTo(30.52, 6);
      expect(result.kKg).toBeCloseTo(95.375, 6);
    });

    it('registry example uses the NRCS default and its output matches fn (#462 design note)', () => {
      const calc = getCalcByName('NPK-1');
      expect(calc.example.inputs).toMatchObject({ excretionNRate: 0.35, excretionPRate: 0.08, excretionKRate: 0.25 });
      const r = calc.fn(calc.example.inputs);
      expect(r.nKg).toBeCloseTo(calc.example.output.nKg, 6);
      expect(r.pKg).toBeCloseTo(calc.example.output.pKg, 6);
      expect(r.kKg).toBeCloseTo(calc.example.output.kKg, 6);
    });
  });

  describe('TIM-1: calendar days touched (labels only)', () => {
    it('same day = 1', () => {
      const calc = getCalcByName('TIM-1');
      expect(calc.fn({ dateA: '2026-04-01', dateB: '2026-04-01' })).toBe(1);
    });
    it('3-day span = 3', () => {
      const calc = getCalcByName('TIM-1');
      expect(calc.fn({ dateA: '2026-04-01', dateB: '2026-04-03' })).toBe(3);
    });
  });

  describe('TIM-2: presence days (per local day, noon for a missing time)', () => {
    it('same day, untimed both ends = 0', () => {
      const calc = getCalcByName('TIM-2');
      expect(calc.fn({ dateOpened: '2026-04-01', timeOpened: null, dateClosed: '2026-04-01', timeClosed: null })).toBe(0);
    });
    it('one day apart, untimed = 1 (noon to noon)', () => {
      const calc = getCalcByName('TIM-2');
      expect(calc.fn({ dateOpened: '2026-04-01', timeOpened: null, dateClosed: '2026-04-02', timeClosed: null })).toBeCloseTo(1, 9);
    });
    it('06:00 to 18:00 next day = 1.5', () => {
      const calc = getCalcByName('TIM-2');
      expect(calc.fn({ dateOpened: '2026-04-01', timeOpened: '06:00', dateClosed: '2026-04-02', timeClosed: '18:00' })).toBeCloseTo(1.5, 9);
    });
  });

  describe('TIM-3: elapsed hours', () => {
    it('Jun 1 08:00 to Jun 2 14:10 = 30.1667 h', () => {
      const calc = getCalcByName('TIM-3');
      expect(calc.fn({ dateOpened: '2026-06-01', timeOpened: '08:00', dateClosed: '2026-06-02', timeClosed: '14:10' })).toBe(30.1667);
    });
  });

  describe('ANI-3: Weaning Target', () => {
    it('adds weaning age days to birth date', () => {
      const calc = getCalcByName('ANI-3');
      // ANI-3 uses Date arithmetic which may shift ±1 day depending on timezone
      const result = calc.fn({ birthDate: '2026-01-01', weaningAgeDays: 205 });
      expect(['2026-07-24', '2026-07-25']).toContain(result);
    });
  });

  describe('ANI-1: Group Totals', () => {
    it('aggregates correctly', () => {
      const calc = getCalcByName('ANI-1');
      const result = calc.fn({
        entries: [
          { headCount: 30, avgWeightKg: 545, dmiPct: 2.5 },
          { headCount: 20, avgWeightKg: 363, dmiPct: 2.5 },
        ],
      });
      expect(result.totalHead).toBe(50);
      // 30×545×0.025 + 20×363×0.025 = 408.75 + 181.5 = 590.25
      expect(result.totalDmiKgPerDay).toBeCloseTo(590.25, 0);
    });
  });

  // OI-0157-B1: ANI-AU / ANI-AUD / ANI-ADA close inline `/ 453.6` drift
  // in dashboard/index.js + events/detail.js. Locked formulas:
  //   ANI-AU  : (headCount × avgWeightKg) / 453.6
  //   ANI-AUD : au × days
  //   ANI-ADA : auds / areaAcres
  describe('ANI-AU: Animal Units (OI-0157-B1)', () => {
    it('matches the example fixture (50 head × 545 kg)', () => {
      const calc = getCalcByName('ANI-AU');
      const result = calc.fn({ headCount: 50, avgWeightKg: 545 });
      // 50 × 545 / 453.6 = 60.0749559...
      expect(result).toBeCloseTo(60.075, 3);
    });

    it('returns 0 for empty group (headCount=0)', () => {
      const calc = getCalcByName('ANI-AU');
      expect(calc.fn({ headCount: 0, avgWeightKg: 500 })).toBe(0);
    });

    it('returns 0 for zero average weight (defensive)', () => {
      const calc = getCalcByName('ANI-AU');
      expect(calc.fn({ headCount: 50, avgWeightKg: 0 })).toBe(0);
    });

    it('round-trips the call-site math: total weight / 453.6 ≡ ANI-AU back-conversion', () => {
      const calc = getCalcByName('ANI-AU');
      // Pre-OI-0157-B1 inline form: totalWeightKg / 453.6
      // Post-OI-0157-B1 form: ANI-AU.fn({ headCount, avgWeightKg: totalWeightKg / max(headCount, 1) })
      const totalHead = 30;
      const totalWeightKg = 16350; // 30 head × 545 kg avg
      const inline = totalWeightKg / 453.6;
      const registry = calc.fn({
        headCount: totalHead,
        avgWeightKg: totalWeightKg / Math.max(totalHead, 1),
      });
      expect(registry).toBeCloseTo(inline, 10);
    });
  });

  describe('ANI-AUD: Animal-Unit-Days (OI-0157-B1)', () => {
    it('matches the example fixture (60 AU × 14 days = 840 AU-days)', () => {
      const calc = getCalcByName('ANI-AUD');
      expect(calc.fn({ au: 60, days: 14 })).toBe(840);
    });

    it('returns 0 for zero days', () => {
      const calc = getCalcByName('ANI-AUD');
      expect(calc.fn({ au: 60, days: 0 })).toBe(0);
    });

    it('returns 0 for zero AU', () => {
      const calc = getCalcByName('ANI-AUD');
      expect(calc.fn({ au: 0, days: 14 })).toBe(0);
    });
  });

  describe('ANI-ADA: AU-days per Acre (OI-0157-B1)', () => {
    it('matches the example fixture (840 AU-days / 20 ac = 42)', () => {
      const calc = getCalcByName('ANI-ADA');
      expect(calc.fn({ auds: 840, areaAcres: 20 })).toBe(42);
    });

    it('returns 0 for zero acres (avoids Infinity in display)', () => {
      const calc = getCalcByName('ANI-ADA');
      expect(calc.fn({ auds: 840, areaAcres: 0 })).toBe(0);
    });

    it('returns 0 for zero auds', () => {
      const calc = getCalcByName('ANI-ADA');
      expect(calc.fn({ auds: 0, areaAcres: 20 })).toBe(0);
    });
  });

  // Forage tier
  describe('FOR-1: Standing Forage DM', () => {
    it('calculates available DM', () => {
      const calc = getCalcByName('FOR-1');
      const result = calc.fn({
        forageHeightCm: 25, residualHeightCm: 10, areaHectares: 10,
        coverPct: 80, dmKgPerCmPerHa: 200, areaPct: 100,
      });
      // (25-10) × 10 × 0.80 × 200 = 24000
      expect(result).toBeCloseTo(24000, 0);
    });

    it('adjusts for strip grazing', () => {
      const calc = getCalcByName('FOR-1');
      const result = calc.fn({
        forageHeightCm: 25, residualHeightCm: 10, areaHectares: 10,
        coverPct: 80, dmKgPerCmPerHa: 200, areaPct: 25,
      });
      // (25-10) × (10×0.25) × 0.80 × 200 = 6000
      expect(result).toBeCloseTo(6000, 0);
    });
  });

  describe('SUR-1: Forage Quality Rating', () => {
    it('classifies correctly', () => {
      const calc = getCalcByName('SUR-1');
      expect(calc.fn({ forageQuality: 20 }).label).toBe('poor');
      expect(calc.fn({ forageQuality: 40 }).label).toBe('fair');
      expect(calc.fn({ forageQuality: 60 }).label).toBe('good');
      expect(calc.fn({ forageQuality: 80 }).label).toBe('excellent');
    });
  });

  describe('REC-1: Recovery Window', () => {
    it('calculates return dates', () => {
      const calc = getCalcByName('REC-1');
      const result = calc.fn({
        observedAt: '2026-04-01', recoveryMinDays: 21, recoveryMaxDays: 60,
      });
      expect(result.earliestReturn).toBe('2026-04-22');
      expect(result.windowCloses).toBe('2026-05-31');
    });
  });

  // OI-0012: Targeted coverage tests
  describe('DMI-1: Consumed DM from Feed (v1 bug fix regression)', () => {
    it('sums delivered DM minus residual', () => {
      const calc = getCalcByName('DMI-1');
      const result = calc.fn({
        entries: [{ qtyKg: 100, dmPct: 88 }, { qtyKg: 50, dmPct: 90 }],
        remainingDmKg: 10,
      });
      // (100×0.88) + (50×0.90) - 10 = 88 + 45 - 10 = 123
      expect(result).toBeCloseTo(123, 1);
    });

    it('applies residual correctly when multiple checks exist (by date, not index)', () => {
      const calc = getCalcByName('DMI-1');
      // The key v2 fix: v1 used array index, v2 time-filters. This tests that
      // the function accepts and computes correctly with any residual value.
      const result = calc.fn({
        entries: [{ qtyKg: 200, dmPct: 90 }],
        remainingDmKg: 50,
      });
      // 200×0.90 - 50 = 130
      expect(result).toBeCloseTo(130, 1);
    });

    it('returns negative when more residual than delivered (valid — overcount)', () => {
      const calc = getCalcByName('DMI-1');
      const result = calc.fn({ entries: [{ qtyKg: 10, dmPct: 88 }], remainingDmKg: 20 });
      expect(result).toBeCloseTo(-11.2, 1);
    });
  });

  describe('DMI-2: Daily DMI Target (lactation-aware)', () => {
    it('uses base dmiPct when not lactating (beef: calf-in-class)', () => {
      const calc = getCalcByName('DMI-2');
      const result = calc.fn({
        headCount: 20, avgWeightKg: 500, dmiPct: 2.5, dmiPctLactating: 3.0, isLactating: false,
      });
      // 20 × 500 × 0.025 = 250
      expect(result).toBeCloseTo(250, 1);
    });

    it('uses dmiPctLactating when lactating (dairy: dried_off_date branching)', () => {
      const calc = getCalcByName('DMI-2');
      const result = calc.fn({
        headCount: 20, avgWeightKg: 500, dmiPct: 2.5, dmiPctLactating: 3.0, isLactating: true,
      });
      // 20 × 500 × 0.030 = 300
      expect(result).toBeCloseTo(300, 1);
    });

    it('lactation increases DMI by expected ratio', () => {
      const calc = getCalcByName('DMI-2');
      const base = calc.fn({ headCount: 10, avgWeightKg: 545, dmiPct: 2.5, dmiPctLactating: 3.0, isLactating: false });
      const lact = calc.fn({ headCount: 10, avgWeightKg: 545, dmiPct: 2.5, dmiPctLactating: 3.0, isLactating: true });
      expect(lact / base).toBeCloseTo(3.0 / 2.5, 2);
    });
  });

  describe('FED-1: Effective Feed Residual', () => {
    it('computes remaining percentage', () => {
      const calc = getCalcByName('FED-1');
      expect(calc.fn({ remainingQuantity: 8, totalDelivered: 20 })).toBeCloseTo(40, 1);
    });

    it('returns 0 when no feed delivered', () => {
      const calc = getCalcByName('FED-1');
      expect(calc.fn({ remainingQuantity: 5, totalDelivered: 0 })).toBe(0);
    });

    it('returns 100 when all feed remains', () => {
      const calc = getCalcByName('FED-1');
      expect(calc.fn({ remainingQuantity: 20, totalDelivered: 20 })).toBeCloseTo(100, 1);
    });
  });

  describe('CST-1: Feed Entry Cost', () => {
    it('sums cost across multiple entries', () => {
      const calc = getCalcByName('CST-1');
      const result = calc.fn({
        entries: [
          { qtyUnits: 10, costPerUnit: 15 },
          { qtyUnits: 5, costPerUnit: 20 },
        ],
      });
      // 10×15 + 5×20 = 150 + 100 = 250
      expect(result).toBe(250);
    });

    it('returns 0 for empty entries', () => {
      const calc = getCalcByName('CST-1');
      expect(calc.fn({ entries: [] })).toBe(0);
    });
  });

  describe('CST-2: Batch Unit Cost', () => {
    it('divides total cost by original quantity', () => {
      const calc = getCalcByName('CST-2');
      expect(calc.fn({ costTotal: 750, quantityOriginal: 50 })).toBe(15);
    });

    it('returns 0 when quantity is 0', () => {
      const calc = getCalcByName('CST-2');
      expect(calc.fn({ costTotal: 100, quantityOriginal: 0 })).toBe(0);
    });
  });

  describe('CST-3: NPK Value per Event', () => {
    it('values NPK using per-kg prices', () => {
      const calc = getCalcByName('CST-3');
      const result = calc.fn({
        nKg: 55.4, pKg: 15.7, kKg: 52.0,
        nPricePerKg: 1.50, pPricePerKg: 2.20, kPricePerKg: 0.90,
      });
      // 55.4×1.5 + 15.7×2.2 + 52.0×0.9 = 83.1 + 34.54 + 46.8 = 164.44
      expect(result).toBeCloseTo(164.44, 1);
    });

    it('returns 0 when all NPK is 0', () => {
      const calc = getCalcByName('CST-3');
      expect(calc.fn({ nKg: 0, pKg: 0, kKg: 0, nPricePerKg: 1.5, pPricePerKg: 2.2, kPricePerKg: 0.9 })).toBe(0);
    });
  });

  describe('REC-1: Recovery Window (strip graze context)', () => {
    it('each strip has independent recovery dates', () => {
      const calc = getCalcByName('REC-1');
      // Strip 1 closed earlier
      const strip1 = calc.fn({ observedAt: '2026-04-01', recoveryMinDays: 21, recoveryMaxDays: 35 });
      // Strip 2 closed later
      const strip2 = calc.fn({ observedAt: '2026-04-10', recoveryMinDays: 21, recoveryMaxDays: 35 });
      // Strip 1 recovers before strip 2
      expect(strip1.earliestReturn).toBe('2026-04-22');
      expect(strip2.earliestReturn).toBe('2026-05-01');
      // Whole-paddock readiness = latest strip recovery → 2026-05-01
      const wholeReady = strip1.earliestReturn > strip2.earliestReturn ? strip1.earliestReturn : strip2.earliestReturn;
      expect(wholeReady).toBe('2026-05-01');
    });
  });

  describe('DMI-5: Daily Stored DMI by Date (interpolation)', () => {
    it('linearly interpolates between checks', () => {
      const calc = getCalcByName('DMI-5');
      const result = calc.fn({
        prevCheckRemainingKg: 200, nextCheckRemainingKg: 150, daysBetweenChecks: 5,
      });
      // (200-150)/5 = 10 kg/day
      expect(result).toBe(10);
    });

    it('returns 0 when days between checks is 0', () => {
      const calc = getCalcByName('DMI-5');
      expect(calc.fn({ prevCheckRemainingKg: 200, nextCheckRemainingKg: 150, daysBetweenChecks: 0 })).toBe(0);
    });
  });

  // CP-54: Forecast + Capacity
  describe('FOR-6: Forecast Standing DM at Date', () => {
    const base = {
      observedAt: '2024-06-01', residualHeightCm: 5, areaHectares: 2,
      areaPct: 100, coverPct: 80, dmKgPerCmPerHa: 110,
      growthCmPerDay: 0.5, recoveryMinDays: 21, recoveryMaxDays: 35,
    };

    it('confidence = min when target_date <= earliest_return', () => {
      const calc = getCalcByName('FOR-6');
      const result = calc.fn({ ...base, targetDate: '2024-06-22' }); // day 21 = recoveryMinDays
      expect(result.confidence).toBe('min');
      // height = 5 + 0.5*21 = 15.5; dm = 15.5 * 2 * 0.8 * 110 = 2728
      expect(result.forecastDmKg).toBeCloseTo(2728, 0);
    });

    it('confidence = mid when between min and max recovery', () => {
      const calc = getCalcByName('FOR-6');
      const result = calc.fn({ ...base, targetDate: '2024-06-29' }); // day 28
      expect(result.confidence).toBe('mid');
    });

    it('confidence = max when at window_closes', () => {
      const calc = getCalcByName('FOR-6');
      const result = calc.fn({ ...base, targetDate: '2024-07-06' }); // day 35 = recoveryMaxDays
      expect(result.confidence).toBe('max');
    });

    it('confidence = past_max when beyond recovery window', () => {
      const calc = getCalcByName('FOR-6');
      const result = calc.fn({ ...base, targetDate: '2024-08-01' }); // day 61
      expect(result.confidence).toBe('past_max');
    });

    it('returns 0 when target_date < observed_at', () => {
      const calc = getCalcByName('FOR-6');
      const result = calc.fn({ ...base, targetDate: '2024-05-15' });
      expect(result.forecastDmKg).toBe(0);
      expect(result.confidence).toBe('min');
    });

    it('strip grazing: sums DM across strips', () => {
      const calc = getCalcByName('FOR-6');
      const strip1 = calc.fn({ ...base, areaPct: 30, targetDate: '2024-06-22' });
      const strip2 = calc.fn({ ...base, areaPct: 70, targetDate: '2024-06-22' });
      const whole = calc.fn({ ...base, areaPct: 100, targetDate: '2024-06-22' });
      // Strip forecasts should sum to whole-paddock forecast
      expect(strip1.forecastDmKg + strip2.forecastDmKg).toBeCloseTo(whole.forecastDmKg, 2);
    });
  });

  describe('CAP-1: Period Capacity Coverage', () => {
    it('full coverage with surplus', () => {
      const calc = getCalcByName('CAP-1');
      const result = calc.fn({
        forecastDmKg: 3000,
        groupDmiKgPerDay: [{ dmiKgPerDay: 250 }, { dmiKgPerDay: 150 }],
        periodDays: 3,
      });
      // demand = 400 * 3 = 1200; supply = 3000
      expect(result.coverageFraction).toBe(1);
      expect(result.coversHours).toBe(72);
      expect(result.shortfallKg).toBe(0);
      // surplus = (3000 - 1200) / (400/24) = 1800 / 16.667 = 108 hours
      expect(result.surplusHours).toBeCloseTo(108, 0);
    });

    it('partial coverage with shortfall', () => {
      const calc = getCalcByName('CAP-1');
      const result = calc.fn({
        forecastDmKg: 600,
        groupDmiKgPerDay: [{ dmiKgPerDay: 400 }],
        periodDays: 3,
      });
      // demand = 1200; supply = 600; coverage = 0.5
      expect(result.coverageFraction).toBe(0.5);
      expect(result.coversHours).toBe(36);
      // OI-0278 S1: CAP-1 returns canonical kg (display converts).
      expect(result.shortfallKg).toBeCloseTo(600, 6);
      expect(result.surplusHours).toBe(0);
    });

    it('never-grazed paddock: 100% shortfall', () => {
      const calc = getCalcByName('CAP-1');
      const result = calc.fn({
        forecastDmKg: 0,
        groupDmiKgPerDay: [{ dmiKgPerDay: 400 }],
        periodDays: 3,
      });
      expect(result.coverageFraction).toBe(0);
      expect(result.coversHours).toBe(0);
      expect(result.shortfallKg).toBeCloseTo(1200, 6);
    });

    it('multi-group: sums DMI across groups', () => {
      const calc = getCalcByName('CAP-1');
      const result = calc.fn({
        forecastDmKg: 2000,
        groupDmiKgPerDay: [{ dmiKgPerDay: 100 }, { dmiKgPerDay: 200 }, { dmiKgPerDay: 100 }],
        periodDays: 5,
      });
      // demand = 400 * 5 = 2000; exact match
      expect(result.dmDemandKg).toBe(2000);
      expect(result.coverageFraction).toBe(1);
      expect(result.surplusHours).toBe(0);
    });

    it('strip-graze: uses summed forecast DM from strips', () => {
      const calc = getCalcByName('CAP-1');
      // Simulate: caller sums FOR-6 across strips before passing in
      const stripSum = 1500 + 3500; // two strips
      const result = calc.fn({
        forecastDmKg: stripSum,
        groupDmiKgPerDay: [{ dmiKgPerDay: 500 }],
        periodDays: 3,
      });
      expect(result.dmAvailableKg).toBe(5000);
      expect(result.dmDemandKg).toBe(1500);
      expect(result.coverageFraction).toBe(1);
    });
  });
});
