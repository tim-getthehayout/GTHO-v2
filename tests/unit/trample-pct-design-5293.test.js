/**
 * Design follow-ups from #5293 (folded into trample PR 4, schema 81 release).
 * - sumBaleNpkRows carries trample skip counts and default kinds, so the event-detail
 *   total row hover note mentions trampled forage.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { sumBaleNpkRows, baleNpkHoverNotes } from '../../src/features/events/rotation-calendar/bale-npk-display.js';

beforeAll(() => setLocale('en', en));

describe('Design #5293: event-detail total row trample hover note', () => {
  const rows = [
    {
      nKg: 10, pKg: 2, kKg: 8, baleDays: 3,
      trampleNpkSkippedNoPreGraze: 1, trampleNpkSkippedNoForageDensity: 0, trampleNpkSkippedNoArea: 2,
      trampleNpkDefaultKinds: ['grass'],
    },
    {
      nKg: 5, pKg: 1, kKg: 4, baleDays: 2,
      trampleNpkSkippedNoPreGraze: 2, trampleNpkSkippedNoForageDensity: 1, trampleNpkSkippedNoArea: 0,
      trampleNpkDefaultKinds: ['legume'],
    },
  ];

  it('sums trample skip counts and unions default kinds', () => {
    const total = sumBaleNpkRows(rows);
    expect(total.trampleNpkSkippedNoPreGraze).toBe(3);
    expect(total.trampleNpkSkippedNoForageDensity).toBe(1);
    expect(total.trampleNpkSkippedNoArea).toBe(2);
    expect(total.trampleNpkDefaultKinds).toEqual(['grass', 'legume']);
  });

  it('mentions trampled forage in the total row hover note', () => {
    const note = baleNpkHoverNotes(sumBaleNpkRows(rows), 'imperial');
    expect(note).toMatch(/3 trampled skipped — no pre-graze height/);
    expect(note).toMatch(/1 trampled skipped — no forage density/);
    expect(note).toMatch(/2 trampled skipped — no paddock area/);
    expect(note).toMatch(/Trampled forage uses default NPK/i);
  });

  it('keeps trample note fields when every row has unknown NPK', () => {
    const total = sumBaleNpkRows([
      { nKg: null, pKg: null, kKg: null, baleDays: 1, trampleNpkSkippedNoArea: 1, trampleNpkDefaultKinds: ['mixed'] },
      { nKg: null, pKg: null, kKg: null, baleDays: 1, trampleNpkSkippedNoArea: 2, trampleNpkDefaultKinds: [] },
    ]);
    expect(total.nKg).toBeNull();
    expect(total.trampleNpkSkippedNoArea).toBe(3);
    expect(total.trampleNpkDefaultKinds).toEqual(['mixed']);
  });
});
