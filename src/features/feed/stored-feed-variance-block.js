/**
 * @file #377 slice 3 — "Budgeted vs actual on-hand" for a locked plan (FED-22/FED-23): on the plan
 * card under the scorecard and in the Reports "Stored feed" tab. Budgeted is the lock's starting
 * on-hand plus receipts minus planned stored DM; actual is the FED-8 on-hand DM; the variance is
 * split into feeding, shrink and other. Read-only; math in `src/calcs/stored-forage-lock.js`.
 */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { formatMeasure } from '../../utils/units.js';
import { formatDollars } from './stored-forage-cost-block.js';

const MINUS = '\u2212';

/** "+1,200 lb" / "−300 lb" (a signed amount in the app's weight unit); "0" stays plain. */
export function signedMeasure(kg, unitSys) {
  if (kg == null || !Number.isFinite(kg)) return null;
  const text = formatMeasure(Math.abs(kg), 'weight', { unitSystem: unitSys });
  if (Math.abs(kg) < 1e-6) return text;
  return `${kg < 0 ? MINUS : '+'}${text}`;
}

function row(testid, label, value) {
  return el('div', { className: 'form-hint', 'data-testid': testid }, [`${label}: ${value}`]);
}

/**
 * @param {object|null} variance  computeLockVariance() result
 * @param {string} unitSys
 * @param {{ testid?: string }} [opts]
 */
export function renderVarianceBlock(variance, unitSys, { testid = 'feed-variance' } = {}) {
  if (!variance || variance.status === 'no_lock' || variance.status === 'period_over' || variance.status === 'not_started') return null;
  const box = el('div', { className: 'feed-variance', 'data-testid': testid }, [
    el('div', { className: 'feed-plan-stat-label' }, [t('feed.varTitle')]),
    row(`${testid}-budgeted`, t('feed.varBudgeted'), formatMeasure(variance.budgetedKg, 'weight', { unitSystem: unitSys })),
  ]);
  if (variance.status === 'hidden') {
    box.appendChild(el('div', { className: 'form-hint', 'data-testid': `${testid}-hidden` }, [t('feed.varHidden')]));
    return box;
  }
  box.appendChild(row(`${testid}-actual`, t('feed.varActual'), formatMeasure(variance.actualKg, 'weight', { unitSystem: unitSys })));
  const dollars = variance.varianceCost == null ? null : formatDollars(Math.abs(variance.varianceCost));
  const sign = variance.varianceCost != null && variance.varianceCost < 0 ? MINUS : '';
  box.appendChild(el('div', {
    className: `feed-variance-total feed-variance-total--${variance.tone}`,
    style: { color: variance.tone === 'green' ? 'var(--green)' : variance.tone === 'red' ? 'var(--red)' : 'var(--text2)' },
    'data-testid': `${testid}-variance`,
  }, [`${t('feed.varVariance')}: ${signedMeasure(variance.varianceKg, unitSys)}${dollars ? ` (\u2248 ${sign}${dollars})` : ''}`]));
  if (variance.feedingKg != null) box.appendChild(row(`${testid}-feeding`, t('feed.varFeeding'), signedMeasure(variance.feedingKg, unitSys)));
  else box.appendChild(row(`${testid}-feeding`, t('feed.varFeeding'), t('feed.varFeedingUnknown')));
  box.appendChild(row(`${testid}-shrink`, t('feed.varShrink'), signedMeasure(variance.shrinkKg, unitSys)));
  if (variance.otherKg != null && Math.abs(variance.otherKg) >= 1e-6) {
    box.appendChild(row(`${testid}-other`, t('feed.varOther'), signedMeasure(variance.otherKg, unitSys)));
  }
  if (variance.receivedKg > 1e-6) {
    box.appendChild(el('div', { className: 'form-hint', 'data-testid': `${testid}-received` }, [
      t('feed.varReceived', { amount: formatMeasure(variance.receivedKg, 'weight', { unitSystem: unitSys }) }),
    ]));
  }
  if (variance.receivedUnknownBatchIds?.length || variance.shrinkUnknown) {
    box.appendChild(el('div', { className: 'form-hint', 'data-testid': `${testid}-unknown` }, [t('feed.varUnknownNote')]));
  }
  return box;
}
