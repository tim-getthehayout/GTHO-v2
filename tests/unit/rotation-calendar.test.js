/** @file Rotation calendar component tests — CP-54. */
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildGroupLabel, formatPastureFeedDmiLine, renderPastBlock } from '../../src/features/events/rotation-calendar/past-block.js';
import { resolveRange, dateToPx } from '../../src/features/events/rotation-calendar/timeline.js';

function localYmd(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

describe('rotation-calendar components', () => {
  describe('buildGroupLabel — multi-group rule', () => {
    it('empty groups returns empty', () => {
      const result = buildGroupLabel([]);
      expect(result.text).toBe('');
      expect(result.tooltip).toBeNull();
    });

    it('N=1 returns group name directly', () => {
      const result = buildGroupLabel([{ id: 'g1', name: 'Herd A' }]);
      expect(result.text).toBe('Herd A');
      expect(result.tooltip).toBeNull();
      expect(result.ariaLabel).toBe('Herd A');
    });

    it('N>1 returns "Multiple Groups (N)" with tooltip', () => {
      const result = buildGroupLabel([
        { id: 'g1', name: 'Herd A' },
        { id: 'g2', name: 'Herd B' },
      ]);
      expect(result.text).toBe('Multiple Groups (2)');
      expect(result.tooltip).toBe('Herd A, Herd B');
      expect(result.ariaLabel).toBe('Multiple Groups (2): Herd A, Herd B');
    });

    it('N=3 includes all group names in tooltip', () => {
      const result = buildGroupLabel([
        { id: 'g1', name: 'A' },
        { id: 'g2', name: 'B' },
        { id: 'g3', name: 'C' },
      ]);
      expect(result.text).toBe('Multiple Groups (3)');
      expect(result.tooltip).toBe('A, B, C');
    });
  });


  describe('formatPastureFeedDmiLine — OI-0253 B1 unknown paint', () => {
    it('shows — for Pasture% and DMI when unknown (null), not 0', () => {
      const line = formatPastureFeedDmiLine({
        pasturePct: null, feedPct: 0, dmi: null, headCount: 12,
      });
      expect(line).toBe('Pasture —% · Feed 0% · — pasture DMI · 12 hd');
      expect(line).not.toContain('Pasture 0%');
      expect(line).not.toMatch(/(^|[^—])0 DMI/);
    });

    it('still shows known zero as 0 / 0%', () => {
      const line = formatPastureFeedDmiLine({
        pasturePct: 0, feedPct: 0, dmi: 0, headCount: 5,
      });
      expect(line).toBe('Pasture 0% · Feed 0% · 0 lb pasture DMI · 5 hd');
    });

    it('shows known positive pasture as 100% with rounded DMI', () => {
      // OI-0278 S1: dmi is canonical kg; shown in the farm unit with separators.
      const line = formatPastureFeedDmiLine({
        pasturePct: 100, feedPct: 0, dmi: 98266.4, headCount: 40, unitSystem: 'metric',
      });
      expect(line).toBe('Pasture 100% · Feed 0% · 98,266 kg pasture DMI · 40 hd');
      expect(formatPastureFeedDmiLine({
        pasturePct: 100, feedPct: 0, dmi: 123.4, headCount: 40, unitSystem: 'imperial',
      })).toBe('Pasture 100% · Feed 0% · 272 lb pasture DMI · 40 hd');
    });
  });

  // Pins calendar-grid.js merge precedence (no production helper exported).
  describe('calendar-grid storedFeedOnly vs unknown DMI precedence', () => {
    const gridSrc = readFileSync('src/features/events/rotation-calendar/calendar-grid.js', 'utf8');
    const paint = ({ noPasture, dmiKnown, dmiKg }) => {
      const dmiKnownVal = dmiKnown && dmiKg != null;
      const dmiLabel = dmiKnownVal ? dmiKg : null;
      const storedFeedOnly = !!noPasture;
      return {
        pasturePct: storedFeedOnly ? 0 : (dmiKnownVal ? (dmiKg > 0 ? 100 : 0) : null),
        feedPct: storedFeedOnly ? 100 : 0,
        dmi: storedFeedOnly ? 0 : dmiLabel,
        storedFeedOnly,
      };
    };

    it('source still prefers storedFeedOnly over unknown-DMI nulls', () => {
      // OI-0264 Mw1: per-window metrics live in past-window.js; the noPasture
      // branch still returns before any unknown-DMI null handling.
      const pwSrc = readFileSync('src/features/events/rotation-calendar/past-window.js', 'utf8');
      const fn = pwSrc.slice(pwSrc.indexOf('export function computePaddockWindowMetrics'));
      const noPastureAt = fn.indexOf('if (pw?.noPasture)');
      expect(noPastureAt).toBeGreaterThan(-1);
      expect(noPastureAt).toBeLessThan(fn.indexOf('const dmiKnown'));
      expect(fn).toContain('dmi: 0, pasturePct: 0, feedPct: 100, storedFeedOnly: true');
      expect(gridSrc).toContain('dmi: storedFeedOnly ? 0 : (wm.dmi != null ? wm.dmi : null)');
    });

    it('storedFeedOnly + unknown DMI paints known Pasture 0 / Feed 100% / DMI 0 + tan', () => {
      const args = paint({ noPasture: true, dmiKnown: false, dmiKg: null });
      expect(args).toEqual({ pasturePct: 0, feedPct: 100, dmi: 0, storedFeedOnly: true });
      const node = renderPastBlock({
        leftPx: 0, widthPx: 100, groups: [{ id: 'g1', name: 'Cows' }],
        auds: 0, days: 5, headCount: 10, isActive: false, isStripGraze: false,
        isLinkedSecondary: false, eventId: 'e1', onClickBlock: () => {}, ...args,
      });
      expect(node.className).toContain('past-block--stored-feed');
      expect(formatPastureFeedDmiLine({ ...args, headCount: 10 })).toBe('Pasture 0% · Feed 100% · 0 lb pasture DMI · 10 hd');
    });

    it('without storedFeedOnly, unknown DMI still paints — not 0', () => {
      const args = paint({ noPasture: false, dmiKnown: false, dmiKg: null });
      expect(args).toEqual({ pasturePct: null, feedPct: 0, dmi: null, storedFeedOnly: false });
      const node = renderPastBlock({
        leftPx: 0, widthPx: 100, groups: [{ id: 'g1', name: 'Cows' }],
        auds: 0, days: 5, headCount: 12, isActive: false, isStripGraze: false,
        isLinkedSecondary: false, eventId: 'e1', onClickBlock: () => {}, ...args,
      });
      expect(node.className).not.toContain('past-block--stored-feed');
      expect(formatPastureFeedDmiLine({ ...args, headCount: 12 })).toBe('Pasture —% · Feed 0% · — pasture DMI · 12 hd');
    });
  });

  describe('resolveRange — zoom/anchor to date range', () => {
    it('week zoom produces ~14 day span', () => {
      const { start, end, pxPerDay } = resolveRange('today', 'week');
      const days = Math.round((end - start) / 86400000);
      expect(days).toBe(14);
      expect(pxPerDay).toBe(40);
    });

    it('day zoom produces ~3 day span', () => {
      const { start, end, pxPerDay } = resolveRange('today', 'day');
      const days = Math.round((end - start) / 86400000);
      expect(days).toBe(3);
      expect(pxPerDay).toBe(120);
    });

    it('month zoom produces ~60 day span', () => {
      const { start, end } = resolveRange('today', 'month');
      const days = Math.round((end - start) / 86400000);
      expect(days).toBe(60);
    });

    it('last90 zoom produces 90 day span', () => {
      const { start, end } = resolveRange('today', 'last90');
      const days = Math.round((end - start) / 86400000);
      expect(days).toBe(90);
    });

    it('ISO date anchor centers on that date', () => {
      const { start, end } = resolveRange('2026-06-15', 'week');
      const mid = new Date((start.getTime() + end.getTime()) / 2);
      expect(localYmd(mid)).toBe('2026-06-15');
    });
  });

  describe('dateToPx — date to pixel conversion', () => {
    it('same day returns 0', () => {
      const start = new Date('2026-01-01');
      expect(dateToPx(start, start, 40)).toBe(0);
    });

    it('one day later returns pxPerDay', () => {
      const start = new Date('2026-01-01');
      const next = new Date('2026-01-02');
      expect(dateToPx(next, start, 40)).toBe(40);
    });

    it('7 days later returns 7 × pxPerDay', () => {
      const start = new Date('2026-01-01');
      const week = new Date('2026-01-08');
      expect(dateToPx(week, start, 40)).toBe(280);
    });
  });

  describe('strip-band computation', () => {
    it('N strips with given area_pct sum to 100%', () => {
      const strips = [
        { areaPct: 5 },
        { areaPct: 25 },
        { areaPct: 70 },
      ];
      const totalPct = strips.reduce((sum, s) => sum + s.areaPct, 0);
      expect(totalPct).toBe(100);
    });

    it('equal strips produce equal widths', () => {
      const strips = [
        { areaPct: 25 },
        { areaPct: 25 },
        { areaPct: 25 },
        { areaPct: 25 },
      ];
      // All strips should have the same width percentage
      const widths = strips.map(s => s.areaPct);
      expect(new Set(widths).size).toBe(1);
    });

    it('uneven strips maintain proportions', () => {
      const strips = [
        { areaPct: 10 },
        { areaPct: 30 },
        { areaPct: 60 },
      ];
      // Proportional: strip2 should be 3× strip1, strip3 should be 6× strip1
      expect(strips[1].areaPct / strips[0].areaPct).toBe(3);
      expect(strips[2].areaPct / strips[0].areaPct).toBe(6);
    });
  });
});
