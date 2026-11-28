/**
 * @file #377 slice 2b — "Stored feed by month" report (L): one shared table
 * for the Feed screen's plan card and the desktop Reports view. Columns:
 * Month | Planned | Eaten | Fed | Savings | Last winter eaten | Last winter fed,
 * with $ under each cell (D5, FED-9) and a season-to-date row. Month
 * attribution is by feeding date (C). Last winter's eaten reads "no feed
 * checks" when it has none, never 0. Math lives in the calcs; this only renders.
 */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { formatMeasure } from '../../utils/units.js';
import { formatDollars } from './stored-forage-cost-block.js';

function kgText(kg, unitSys) {
  return formatMeasure(kg, 'weight', { unitSystem: unitSys });
}

function toneColor(tone) {
  if (tone === 'green') return 'var(--green)';
  if (tone === 'amber') return 'var(--amber)';
  return 'var(--text2)';
}

/** Cell: DM, with the $ under it when known. */
function moneyCell(text, dollars, style = null, attrs = {}) {
  const money = formatDollars(dollars);
  return el('td', { ...attrs, ...(style ? { style } : {}) }, [
    text,
    money ? el('div', { className: 'feed-plan-cell-cost' }, [money]) : null,
  ]);
}

function fedCell(fedKg, fedCost, unitSys, attrs = {}) {
  if (fedKg == null) return el('td', { className: 'form-hint', ...attrs }, [t('feed.planFedUnknownShort')]);
  return moneyCell(kgText(fedKg, unitSys), fedCost, null, attrs);
}

function lastEatenCell(row, unitSys, attrs = {}) {
  if (!row || row.eatenKg == null) return el('td', { className: 'form-hint', ...attrs }, [t('feed.lastWinterNoFeedChecks')]);
  return el('td', attrs, [kgText(row.eatenKg, unitSys)]);
}

/**
 * The by-month table. `summary` is the #436 summary, `cost` FED-9, and
 * `lastWinter` `{ months: FED-12 rows aligned with summary.months, season: FED-12
 * row for period start → today }` (optional; columns show "—" without it).
 */
export function renderStoredFeedByMonth({ summary, cost, lastWinter }, unitSys, { testid = 'feed-plan-month-table' } = {}) {
  const months = summary?.months || [];
  const lwMonths = lastWinter?.months || [];
  const head = el('thead', {}, [el('tr', {}, [
    el('th', {}, [t('feed.planMonthCol')]),
    el('th', {}, [t('feed.planPlanned')]),
    el('th', {}, [t('feed.planEaten')]),
    el('th', {}, [t('feed.planFed')]),
    el('th', {}, [t('feed.planSavings')]),
    el('th', {}, [t('feed.lastWinterEatenCol')]),
    el('th', {}, [t('feed.lastWinterFedCol')]),
  ])]);
  const body = months.map((m, i) => {
    const mc = cost?.months?.[i] || null;
    const lw = lwMonths[i] || null;
    return el('tr', { 'data-testid': 'feed-plan-month-row', 'data-month': m.month }, [
      el('td', {}, [m.month]),
      el('td', {}, [kgText(m.plannedKg, unitSys)]),
      moneyCell(kgText(m.eatenKg, unitSys), mc?.eatenCost),
      mc ? fedCell(mc.fedKg, mc.fedCost, unitSys) : el('td', {}, ['\u2014']),
      moneyCell(kgText(m.savingsKg, unitSys), mc?.savingsCost, { color: toneColor(m.tone) }),
      lw ? lastEatenCell(lw, unitSys, { 'data-testid': 'feed-plan-month-lw-eaten' }) : el('td', {}, ['\u2014']),
      lw ? fedCell(lw.fedKg, lw.fedCost, unitSys, { 'data-testid': 'feed-plan-month-lw-fed' }) : el('td', {}, ['\u2014']),
    ]);
  });
  const s = summary?.seasonToDate;
  const sc = cost?.seasonToDate || null;
  const lws = lastWinter?.season || null;
  const total = s ? el('tr', { className: 'feed-plan-month-total', 'data-testid': 'feed-plan-month-total' }, [
    el('td', {}, [t('feed.planSeasonToDate')]),
    el('td', {}, [kgText(s.plannedKg, unitSys)]),
    moneyCell(kgText(s.eatenKg, unitSys), sc?.eatenCost),
    sc ? fedCell(sc.fedKg, sc.fedCost, unitSys) : el('td', {}, ['\u2014']),
    moneyCell(kgText(s.savingsKg, unitSys), sc?.savingsCost, { color: toneColor(s.tone) }),
    lws ? lastEatenCell(lws, unitSys) : el('td', {}, ['\u2014']),
    lws ? fedCell(lws.fedKg, lws.fedCost, unitSys) : el('td', {}, ['\u2014']),
  ]) : null;
  return el('table', { className: 'feed-plan-months', 'data-testid': testid }, [
    head,
    el('tbody', {}, [...body, total]),
  ]);
}
