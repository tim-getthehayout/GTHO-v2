/**
 * @file OI-0297 P1 — Settings → Tools → Calculations: renders the whole registry, counts header,
 * search, deep link, exposure chips; registry-only (no store, no Supabase); open to every farm member.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import '../../../src/calcs/register-all.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import { getAllCalcs } from '../../../src/utils/calc-registry.js';
import { renderCalculationsScreen, CALCULATIONS_ROUTE } from '../../../src/features/settings/calculations.js';

const src = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8');
const mount = (hash = CALCULATIONS_ROUTE) => {
  window.location.hash = hash;
  document.body.innerHTML = '';
  const container = document.createElement('div');
  document.body.appendChild(container);
  renderCalculationsScreen(container);
  return container;
};
const card = (id) => document.querySelector(`[data-testid="calc-${id}"]`);
const visibleIds = () => [...document.querySelectorAll('[data-calc-id]')].filter((c) => !c.hidden && !c.parentElement.hidden).map((c) => c.dataset.calcId);

beforeEach(() => {
  setLocale('en', enLocale);
});

describe('Calculations screen (OI-0297 P1)', () => {
  it('lists every registered calc once, grouped by category, with the counts header from the registry', () => {
    mount();
    const all = getAllCalcs().map((c) => c.name).sort();
    expect([...document.querySelectorAll('[data-calc-id]')].map((c) => c.dataset.calcId).sort()).toEqual(all);
    expect(all).toHaveLength(78);
    expect(document.querySelector('[data-testid="calculations-counts"]').textContent)
      .toBe('78 calculations · 60 readable by the assistant · 7 applied in every read · 11 planned');
    const headers = [...document.querySelectorAll('[data-testid^="calculations-category-"]')].map((h) => h.textContent);
    expect(headers).toEqual([...headers].sort());
    expect(headers).toContain('FEED');
    const block = document.querySelector('[data-testid="calculations-hay-defaults"]');
    expect(block.textContent).toContain('Default hay NPK % (used when there is no forage test)');
    expect(block.textContent).toContain('elemental, % of DM');
    expect(block.textContent).toContain('FSA3043-PD-6-2015RV');
    expect(block.textContent).toContain('https://www.uaex.uada.edu/publications/pdf/FSA-3043.pdf');
    expect(block.textContent).toContain('N = CP / 6.25');
    expect(block.textContent).toContain('A forage test on the batch or feed type overrides the default.');
    expect(block.querySelector('[data-testid="calculations-hay-defaults-grass"]').textContent).toContain('2.10');
    expect(block.querySelector('[data-testid="calculations-hay-defaults-grass"]').textContent).toContain('grass hay');
    expect(block.querySelector('[data-testid="calculations-hay-defaults-mixed"]').textContent).toContain('1.84');
    expect(block.querySelector('[data-testid="calculations-hay-defaults-legume"]').textContent).toContain('3.12');
    expect(block.querySelector('[data-testid="calculations-hay-defaults-peanut"]').textContent).toContain('1.82');
    expect(block.querySelector('[data-testid="calculations-hay-defaults-silage"]').textContent).toContain('2.16');
    const list = document.querySelector('[data-testid="calculations-list"]');
    expect(block.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(all).toHaveLength(78);
  });

  it('shows equation, inputs, output, source, ruling, example, screens and spec ref for a calc', () => {
    mount();
    const c = card('FED-8');
    expect(c.textContent).toContain('Stored-Forage Season Forecast');
    expect(c.querySelector('[data-testid="calc-formula-FED-8"]').textContent.length).toBeGreaterThan(10);
    expect(c.querySelector('[data-testid^="calc-input-FED-8-"]')).toBeTruthy();
    expect(c.querySelector('[data-testid="calc-source-FED-8"]').textContent).toContain('GTHO rule');
    expect(c.querySelector('[data-testid="calc-ruling-FED-8"]').textContent.length).toBeGreaterThan(5);
    expect(c.querySelector('[data-testid="calc-example-FED-8"]').textContent).toMatch(/→/);
    expect(c.textContent).toContain('V2_CALCULATION_SPEC.md §4.6');
  });

  it('the exposure chip says what the assistant can do with each calc', () => {
    mount();
    const chip = (id) => document.querySelector(`[data-testid="calc-exposure-${id}"]`);
    expect(chip('FED-8').textContent).toBe('Assistant: feed_inventory');
    expect(chip('FED-8').dataset.exposure).toBe('tools');
    expect(chip('DMI-8').textContent).toBe('Assistant: event_feed_outlook');
    expect(chip('TIM-1').textContent).toBe('Applied in every assistant read');
    expect(chip('TIM-1').dataset.exposure).toBe('folded');
    expect(chip('ANI-1').textContent).toBe('Assistant: planned (OI-0297 P4)');
    expect(chip('ANI-1').dataset.exposure).toBe('planned');
  });

  it('the renamed lactation calc shows its old name', () => {
    mount();
    expect(card('ANI-LAC').textContent).toContain('also known as Lactation status');
  });

  it('search filters by id, title, description and input name, and says when nothing matches', () => {
    mount();
    const search = document.querySelector('[data-testid="calculations-search"]');
    const type = (value) => { search.value = value; search.dispatchEvent(new Event('input')); };
    type('weaning');
    expect(visibleIds()).toContain('ANI-3');
    expect(visibleIds().length).toBeLessThan(10);
    expect(document.querySelector('[data-testid="calculations-shown"]').textContent).toMatch(/^\d+ of 78 shown$/);
    type('fed-8');
    expect(visibleIds()).toContain('FED-8');
    expect(visibleIds()).not.toContain('FED-7');
    type('lactation status'); // an alias
    expect(visibleIds()).toContain('ANI-LAC');
    type('zzzz-nothing');
    expect(visibleIds()).toEqual([]);
    expect(document.querySelector('[data-testid="calculations-empty"]').textContent).toBe('No calculations match “zzzz-nothing”.');
    type('');
    expect(visibleIds()).toHaveLength(78);
    expect(document.querySelector('[data-testid="calculations-empty"]').hidden).toBe(true);
  });

  it('deep link ?id= opens and marks that calc; an alias resolves; an unknown id says so', () => {
    mount(`${CALCULATIONS_ROUTE}?id=FED-8`);
    expect(card('FED-8').hasAttribute('open')).toBe(true);
    expect(card('FED-8').dataset.linked).toBe('true');
    expect(card('FED-7').hasAttribute('open')).toBe(false);
    mount(`${CALCULATIONS_ROUTE}?id=Lactation%20status`);
    expect(card('ANI-LAC').hasAttribute('open')).toBe(true);
    mount(`${CALCULATIONS_ROUTE}?id=NOPE-1`);
    expect(document.querySelector('[data-testid="calculations-id-not-found"]').textContent).toBe('No calculation has the id NOPE-1.');
    expect(document.querySelectorAll('[data-calc-id][open]')).toHaveLength(0);
  });

  it('Back goes to Settings', () => {
    mount();
    document.querySelector('[data-testid="calculations-back"]').click();
    expect(window.location.hash).toBe('#/settings');
  });
});

describe('Calculations screen is registry-only and open to every farm member', () => {
  it('imports no store, Supabase client or sync code, and makes no network call', () => {
    const text = src('src/features/settings/calculations.js');
    for (const banned of ['data/store', 'supabase', 'fetch(', 'sync', 'innerHTML']) expect(text, banned).not.toContain(banned);
  });

  it('the route is registered without requireDev, and the Reports reference tab is gone', () => {
    const main = src('src/main.js');
    expect(main).toMatch(/route\(CALCULATIONS_ROUTE, renderCalculationsScreen\);/);
    expect(main).not.toMatch(/requireDev\(renderCalculationsScreen\)/);
    expect(CALCULATIONS_ROUTE).toBe('#/settings/calculations');
    expect(existsSync(resolve(process.cwd(), 'src/features/reports/reference-console.js'))).toBe(false);
    const reports = src('src/features/reports/index.js');
    expect(reports).not.toMatch(/reference-console|renderReferenceConsole|tabReference|'reference'/);
    expect(JSON.stringify(enLocale.reports)).not.toMatch(/tabReference|calcRefTitle/);
    expect(src('tests/e2e/smoke.spec.js')).not.toContain('reference-console');
  });
});
