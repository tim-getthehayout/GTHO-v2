import { DARK, LIGHT, RULES, contrastRatio, declared, findRule, parseHex, resolveValue } from './helpers/theme-resolve.js';
/**
 * Migration 081 close-out UI — compiled-state proof. PR 4 releases schema 81, so the
 * default compiled state shows Trampled (%) on post-graze cards and getValues()
 * returns tramplePct.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { isTramplePctReleased } from '../../src/data/schema-release.js';
import { renderPostGrazeCard } from '../../src/features/observations/post-graze-card.js';

beforeAll(() => setLocale('en', en));

describe('trample % close-out UI — released gate', () => {
  it('shows Trampled (%) and returns tramplePct from getValues() once schema 81 is released', () => {
    expect(isTramplePctReleased()).toBe(true);
    const card = renderPostGrazeCard({
      initialValues: { residualHeightCm: 10, tramplePct: 33 },
    });
    expect(card.container.querySelector('[data-testid="obs-card-trample-pct"]')).not.toBeNull();
    expect(card.container.querySelector('[data-testid="obs-card-trample-slider"]')).not.toBeNull();
    const values = card.getValues();
    expect(values.tramplePct).toBe(33);
    expect(card.validate()).toEqual({ valid: true, errors: [] });
  });
});

describe('trample % error message contrast', () => {
  for (const [name, tokens] of [['light', LIGHT], ['dark', DARK]]) {
    it('meets 4.5:1 on the page and sheet backgrounds in ' + name + ' mode', () => {
      const color = declared(findRule(RULES, '.obs-trample-error'), 'color');
      expect(color).toBe('var(--on-tint-red)');
      const fg = parseHex(resolveValue(color, tokens));
      for (const bg of ['--bg', '--bg2', '--bg3']) {
        expect(contrastRatio(fg, parseHex(resolveValue('var(' + bg + ')', tokens)))).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});
