/**
 * @file Settings → Tools → Calculations (OI-0297 P1; replaces reports/reference-console.js and the
 * Reports "Calc reference" tab). Every registered calc: equation, inputs, output, source and ruling,
 * a worked example, where farmers see it, and whether the assistant can read it. Methods only:
 * registry metadata, no farm rows, no Supabase calls, no writes, works offline. Visible to every farm
 * member (Tim, card t2106s8426), so it is deliberately not behind requireDev.
 * Route `#/settings/calculations`; deep link `#/settings/calculations?id=FED-8` (an alias also works).
 */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { navigate } from '../../ui/router.js';
import { getAllCalcs, getCalcByName } from '../../utils/calc-registry.js';
import {
  catalogCounts, compareCalcIds, connectorKind, filterCalcs, sortedCalcs,
} from '../../utils/calc-catalog.js';
import { renderHayNpkDefaultsBlock } from './hay-npk-defaults-block.js';

export const CALCULATIONS_ROUTE = '#/settings/calculations';

/** The `id` query parameter of the current hash, or null. */
function deepLinkId() {
  const raw = window.location.hash || '';
  const q = raw.indexOf('?');
  if (q === -1) return null;
  return new URLSearchParams(raw.slice(q + 1)).get('id');
}

const mono = { fontFamily: 'var(--font-mono)', fontSize: '12px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' };
const json = (value) => JSON.stringify(value);

/** The exposure chip: which assistant tool answers this calc, or why none does yet. */
function exposureChip(calc) {
  const kind = connectorKind(calc);
  if (kind === 'tools') {
    return el('span', { className: 'badge badge-green', 'data-testid': `calc-exposure-${calc.name}`, 'data-exposure': 'tools' }, [
      t('calculations.exposure.tools', { tools: calc.connector.tools.join(', ') }),
    ]);
  }
  if (kind === 'folded') {
    return el('span', { className: 'badge badge-outline', 'data-testid': `calc-exposure-${calc.name}`, 'data-exposure': 'folded', title: calc.connector.folded }, [
      t('calculations.exposure.folded'),
    ]);
  }
  if (kind === 'planned') {
    return el('span', { className: 'badge badge-amber', 'data-testid': `calc-exposure-${calc.name}`, 'data-exposure': 'planned' }, [
      t('calculations.exposure.planned', { phase: calc.connector.planned }),
    ]);
  }
  return el('span', { className: 'badge badge-amber', 'data-testid': `calc-exposure-${calc.name}`, 'data-exposure': 'missing' }, [
    t('calculations.exposure.missing'),
  ]);
}

const field = (label, body, testid) => el('div', { style: { marginTop: 'var(--space-2)' }, 'data-testid': testid }, [
  el('div', { className: 'form-hint', style: { fontWeight: '600' } }, [label]),
  body,
]);

function inputsTable(calc) {
  const inputs = calc.inputs ?? [];
  if (!inputs.length) return el('div', { className: 'form-hint' }, [t('calculations.noInputs')]);
  return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, inputs.map((i) => el('div', {
    className: 'ft-row-detail', 'data-testid': `calc-input-${calc.name}-${i.name}`,
  }, [
    el('span', { style: { ...mono, fontWeight: '600' } }, [i.name]),
    ` · ${i.type} · ${i.unit || '—'}`,
    i.configKey ? ` · ${t('calculations.farmSetting')}: ${i.configKey}` : '',
    i.notes ? ` · ${i.notes}` : '',
  ])));
}

function calcCard(calc, { open }) {
  const body = el('div', { style: { padding: '0 var(--space-3) var(--space-3)' } }, [
    el('div', { className: 'ft-row-detail', style: { marginTop: 'var(--space-2)' } }, [calc.description]),
    field(t('calculations.formula'), el('div', { style: mono, 'data-testid': `calc-formula-${calc.name}` }, [calc.formula]), null),
    field(t('calculations.inputs'), inputsTable(calc), null),
    field(t('calculations.output'), el('div', { className: 'ft-row-detail' }, [
      `${calc.output?.type ?? '—'} · ${calc.output?.unit || '—'}`,
      calc.output?.shape ? el('div', { style: mono }, [calc.output.shape]) : '',
    ].filter((c) => c !== '')), null),
    field(t('calculations.source'), el('div', { className: 'ft-row-detail' }, [calc.source ?? '—']), `calc-source-${calc.name}`),
    calc.ruling ? field(t('calculations.ruling'), el('div', { className: 'ft-row-detail', style: { overflowWrap: 'anywhere' } }, [calc.ruling]), `calc-ruling-${calc.name}`) : null,
    calc.method?.length ? field(t('calculations.method'), el('div', { className: 'ft-row-detail' }, [calc.method.join(' · ')]), null) : null,
    calc.example ? field(t('calculations.example'), el('div', { style: mono, 'data-testid': `calc-example-${calc.name}` }, [
      `${json(calc.example.inputs)}\n→ ${json(calc.example.output)}`,
    ]), null) : null,
    calc.screens?.length ? field(t('calculations.screens'), el('div', { className: 'ft-row-detail' }, [calc.screens.join(', ')]), null) : null,
    calc.notes ? field(t('calculations.notes'), el('div', { className: 'ft-row-detail' }, [calc.notes]), null) : null,
    field(t('calculations.specRef'), el('div', { className: 'ft-row-detail' }, [calc.specRef ?? '—']), null),
    calc.primitives?.length ? field(t('calculations.builtOn'), el('div', { className: 'ft-row-detail' }, [calc.primitives.join(', ')]), `calc-primitives-${calc.name}`) : null,
  ].filter(Boolean));

  const summary = el('summary', {
    style: { cursor: 'pointer', padding: 'var(--space-3)', display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' },
  }, [
    el('span', { style: { ...mono, fontWeight: '700', fontSize: '13px', whiteSpace: 'nowrap' } }, [calc.name]),
    el('span', { style: { fontWeight: '600', fontSize: '14px' } }, [calc.title ?? calc.description]),
    exposureChip(calc),
    ...(calc.aliases?.length ? [el('span', { className: 'form-hint' }, [t('calculations.alsoKnownAs', { names: calc.aliases.join(', ') })])] : []),
  ]);

  const card = el('details', {
    className: 'card',
    style: { padding: '0', marginBottom: 'var(--space-2)' },
    'data-testid': `calc-${calc.name}`,
    'data-calc-id': calc.name,
  }, [summary, body]);
  if (open) card.setAttribute('open', '');
  return card;
}

/**
 * Render the Calculations screen into `container`.
 * @param {HTMLElement} container
 */
export function renderCalculationsScreen(container) {
  const calcs = sortedCalcs();
  const counts = catalogCounts(getAllCalcs());
  const linked = deepLinkId();
  const linkedCalc = linked ? getCalcByName(linked) : null;

  const countsLine = el('div', { className: 'form-hint', 'data-testid': 'calculations-counts' }, [
    t('calculations.counts', counts),
  ]);
  const shownLine = el('div', { className: 'form-hint', 'data-testid': 'calculations-shown' });
  const emptyLine = el('div', { className: 'form-hint', 'data-testid': 'calculations-empty' });
  emptyLine.hidden = true;

  const cards = new Map();
  const groups = [];
  const list = el('div', { 'data-testid': 'calculations-list' });
  for (const category of [...new Set(calcs.map((c) => c.category))].sort()) {
    const members = calcs.filter((c) => c.category === category).sort((a, b) => compareCalcIds(a.name, b.name));
    const header = el('div', { className: 'species-header', 'data-testid': `calculations-category-${category}` }, [category.toUpperCase()]);
    const group = el('div', { style: { marginBottom: 'var(--space-4)' } }, [header]);
    for (const calc of members) {
      const card = calcCard(calc, { open: linkedCalc?.name === calc.name });
      cards.set(calc.name, card);
      group.appendChild(card);
    }
    groups.push({ group, members });
    list.appendChild(group);
  }

  const search = el('input', {
    type: 'search', className: 'auth-input', placeholder: t('calculations.searchPlaceholder'),
    'aria-label': t('calculations.searchLabel'), 'data-testid': 'calculations-search',
  });

  const applyFilter = () => {
    const q = search.value;
    const matched = new Set(filterCalcs(calcs, { q }).map((c) => c.name));
    for (const [name, card] of cards) card.hidden = !matched.has(name);
    for (const { group, members } of groups) group.hidden = !members.some((c) => matched.has(c.name));
    shownLine.textContent = t('calculations.shown', { shown: matched.size, total: calcs.length });
    emptyLine.hidden = matched.size > 0;
    emptyLine.textContent = matched.size > 0 ? '' : t('calculations.noMatch', { q: q.trim() });
  };
  search.addEventListener('input', applyFilter);
  applyFilter();

  container.appendChild(el('div', { 'data-testid': 'calculations-screen' }, [
    el('button', {
      className: 'btn btn-outline btn-sm', 'data-testid': 'calculations-back', onClick: () => navigate('#/settings'),
    }, [t('calculations.back')]),
    el('h1', { className: 'screen-heading', style: { marginTop: 'var(--space-3)' } }, [t('calculations.title')]),
    el('div', { className: 'form-hint' }, [t('calculations.intro')]),
    countsLine,
    renderHayNpkDefaultsBlock(),
    el('div', { style: { margin: 'var(--space-3) 0' } }, [search, shownLine, emptyLine]),
    linked && !linkedCalc ? el('div', { className: 'form-hint', 'data-testid': 'calculations-id-not-found' }, [t('calculations.idNotFound', { id: linked })]) : null,
    list,
  ].filter(Boolean)));

  // Deep link: the linked card is already open; bring it into view once it is in the page.
  const target = linkedCalc ? cards.get(linkedCalc.name) : null;
  if (target) {
    target.setAttribute('data-linked', 'true');
    target.style.outline = '2px solid var(--green, #3a7)';
    if (typeof target.scrollIntoView === 'function') setTimeout(() => target.scrollIntoView({ block: 'start' }), 0);
  }
}
