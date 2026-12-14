/**
 * @file Calculations screen reference table for the default hay N/P/K %.
 * Not a registered calc. Values come from the constants module.
 */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { HAY_KIND_ORDER, HAY_NPK_DEFAULTS, HAY_NPK_CITATION } from '../../calcs/primitives/hay-npk-defaults.js';

const KIND_KEYS = {
  grass: 'hayNpk.kind.grass',
  mixed: 'hayNpk.kind.mixed',
  legume: 'hayNpk.kind.legume',
  peanut: 'hayNpk.kind.peanut',
  silage: 'hayNpk.kind.silage',
};

/** The five hay kinds, the citation, and the override line. */
export function renderHayNpkDefaultsBlock() {
  const cite = HAY_NPK_CITATION;
  const rows = HAY_KIND_ORDER.map((kind) => {
    const pct = HAY_NPK_DEFAULTS[kind];
    return el('tr', { 'data-testid': `calculations-hay-defaults-${kind}` }, [
      el('td', {}, [t(KIND_KEYS[kind])]),
      el('td', {}, [pct.n.toFixed(2)]),
      el('td', {}, [pct.p.toFixed(2)]),
      el('td', {}, [pct.k.toFixed(2)]),
    ]);
  });
  return el('section', { 'data-testid': 'calculations-hay-defaults', style: { margin: 'var(--space-3) 0' } }, [
    el('h2', {}, [t('calculations.hayDefaults.heading')]),
    el('p', { className: 'form-hint' }, [t('calculations.hayDefaults.unit')]),
    el('table', {}, [
      el('thead', {}, [
        el('tr', {}, [
          el('th', {}, [t('calculations.hayDefaults.kind')]),
          el('th', {}, ['N']),
          el('th', {}, ['P']),
          el('th', {}, ['K']),
        ]),
      ]),
      el('tbody', {}, rows),
    ]),
    el('p', { className: 'form-hint' }, [t('calculations.hayDefaults.citation', {
      publisher: cite.publisher,
      title: cite.title,
      author: cite.author,
      documentCode: cite.documentCode,
      url: cite.url,
    })]),
    el('p', { className: 'form-hint' }, [t('calculations.hayDefaults.nFromCp')]),
    el('p', { className: 'form-hint' }, [t('calculations.hayDefaults.override')]),
  ]);
}
