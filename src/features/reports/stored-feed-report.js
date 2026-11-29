/**
 * @file #377 slice 2b — Reports view "Stored feed by month" (L). The same
 * shared table as the Feed card (`stored-feed-by-month.js`), for the active
 * farm's plan, with the period and the $ price note. Read-only.
 */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getActiveFarmId } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { computeFarmPlanSummary } from '../feed/stored-feed-plan-card.js';
import { computeLastWinter } from '../feed/stored-forage-scorecard.js';
import { renderStoredFeedByMonth } from '../feed/stored-feed-by-month.js';
import { renderPriceNote } from '../feed/stored-forage-cost-block.js';
import { renderVarianceBlock } from '../feed/stored-feed-variance-block.js';

export function renderStoredFeedReportTab(today = getLocalTodayStr()) {
  const wrap = el('div', { 'data-testid': 'reports-stored-feed' });
  const farmId = getActiveFarmId();
  const data = farmId ? computeFarmPlanSummary(farmId, today) : null;
  if (!data?.plan) {
    wrap.appendChild(el('p', { className: 'form-hint', style: { fontStyle: 'italic' }, 'data-testid': 'reports-stored-feed-empty' }, [
      t('reports.storedFeedEmpty'),
    ]));
    return wrap;
  }
  const unitSys = getUnitSystem();
  const s = data.summary;
  const lastWinter = computeLastWinter({
    ctx: data.ctx, periodStart: s.period.start, periodEnd: s.period.end, today, months: s.months,
  });
  wrap.appendChild(el('div', { className: 'species-header', style: { marginTop: 'var(--space-4)' } }, [t('feed.reportTitle')]));
  wrap.appendChild(el('div', { className: 'form-hint', 'data-testid': 'reports-stored-feed-period' }, [`${s.period.start} – ${s.period.end}`]));
  const note = renderPriceNote(data.cost, unitSys);
  if (note) wrap.appendChild(note);
  wrap.appendChild(el('div', { className: 'reports-table-scroll' }, [
    renderStoredFeedByMonth({ summary: s, cost: data.cost, lastWinter }, unitSys, { testid: 'reports-stored-feed-table' }),
  ]));
  // #377 slice 3: budgeted vs actual on-hand against the current lock (only once 055 is released and the plan is locked).
  const variance = renderVarianceBlock(data.variance, unitSys, { testid: 'reports-stored-feed-variance' });
  if (variance) wrap.appendChild(variance);
  if (data.lock) {
    wrap.appendChild(el('div', { className: 'form-hint', 'data-testid': 'reports-stored-feed-locked' }, [
      t('feed.lockedLine', { date: data.lock.lockDate, note: data.lock.note }),
    ]));
  }
  if (data.eatenMixed) {
    wrap.appendChild(el('div', { className: 'form-hint', 'data-testid': 'reports-stored-feed-eaten-mixed' }, [t('feed.eatenMixedNote')]));
  }
  return wrap;
}
