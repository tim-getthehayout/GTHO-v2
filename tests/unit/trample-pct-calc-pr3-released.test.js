/**
 * Trample percentage PR 3 — released Map Data Report Trampled columns proof.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';

vi.mock('../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    isTramplePctReleased: (...args) => (args.length === 0
      ? actual.isTramplePctReleased(81, [])
      : actual.isTramplePctReleased(...args)),
  };
});

import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { mapDataCsvModel } from '../../src/features/reports/map-data-report.js';

beforeAll(() => setLocale('en', en));

describe('Map Data Report Trampled columns (released)', () => {
  it('places Trampled N/P/K columns right after Residual in CSV export', () => {
    const model = mapDataCsvModel({
      layer: 'imported',
      emptyRange: false,
      rows: [{
        locationId: 'l1', name: 'North Pasture', status: 'known',
        livestockNKg: 10, livestockPKg: 2, livestockKKg: 8,
        residualNKg: 4, residualPKg: 1, residualKKg: 3,
        trampleNKg: 20, tramplePKg: 4, trampleKKg: 18,
        fertilizerNKg: 0, fertilizerPKg: 0, fertilizerKKg: 0,
        transferredInNKg: 0, transferredInPKg: 0, transferredInKKg: 0,
        transferredOutNKg: 0, transferredOutPKg: 0, transferredOutKKg: 0,
        harvestedOutNKg: 0, harvestedOutPKg: 0, harvestedOutKKg: 0,
        netNKg: 34, netPKg: 7, netKKg: 29, netNpkPerHa: 17.5,
      }],
    }, 'metric');
    const headers = model.columns.map((c) => c.header);
    const resIdx = headers.indexOf('Residual K (kg)');
    expect(resIdx).toBeGreaterThan(-1);
    expect(headers.slice(resIdx + 1, resIdx + 4)).toEqual([
      'Trampled N (kg)',
      'Trampled P (kg)',
      'Trampled K (kg)',
    ]);
    expect(model.rows[0].trampleN).toBe(20);
    expect(model.rows[0].trampleP).toBe(4);
    expect(model.rows[0].trampleK).toBe(18);
  });
});
