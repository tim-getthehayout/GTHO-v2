/**
 * @file #377 slice 3 — plan lock (Le1), starting on-hand (Os1) and budget price (M): the lock
 * form block (shared by "Lock plan" and the Change plan save), the "Lock plan" sheet and the
 * store writes that supersede the old lock and add the new one. Math lives in
 * `src/calcs/stored-forage-lock.js`. Everything here is behind `isPlanLockReleased()`
 * (migration 055 is held, so none of it shows until the ceiling reaches 55).
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM } from '../../ui/sheet.js';
import { getAll, add, update } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { formatMeasure, shortUnit } from '../../utils/units.js';
import { toDisplayValue, toStoredValue } from '../settings/unit-descriptor.js';
import { isPlanLockReleased } from '../../data/schema-release.js';
import * as Lock from '../../entities/stored-feed-plan-lock.js';
import { excludedBatchIds } from '../../calcs/budget-batch-flag.js';
import {
  currentLock, buildPlanSnapshot, unconvertedPlanLines, lockStartingOnHand, resolveOpeningOnHand, lockBudgetPrice,
} from '../../calcs/stored-forage-lock.js';
import { blockerText } from './stored-forage-forecast-block.js';

const WEIGHT = { measureType: 'weight' };
const PRICE = { measureType: 'weight', inverted: true };

/** The plan's current lock, or null (also null while 055 is held). */
export function currentLockFor(planId) {
  if (!planId || !isPlanLockReleased()) return null;
  return currentLock(getAll('storedFeedPlanLocks'), planId);
}

function factsNow(today) {
  const batches = getAll('batches');
  const feedTypes = getAll('feedTypes');
  return {
    start: lockStartingOnHand({
      batches, feedTypes, adjustments: getAll('batchAdjustments'), balances: getAll('batchLocationBalances'), today,
    }),
    price: lockBudgetPrice({ batches, feedTypes }),
  };
}

const num = v => (v === '' || v == null ? null : Number(v));

/**
 * The lock fields as a form block: note, starting on-hand (computed, confirm or override; "Count
 * your hay" and a required typed figure when FED-8 is hidden) and budget price (editable).
 * `read()` returns `{ errors, values }`; values are `{ note, computedKgDm, openingKgDm, priceKgDm }`.
 * @param {{ today?: string, noteLabelKey?: string }} [opts]
 */
export function buildLockForm({ today = getLocalTodayStr(), noteLabelKey = 'feed.lockNote' } = {}) {
  const unitSys = getUnitSystem();
  const { start, price } = factsNow(today);
  const noteIn = el('textarea', { rows: '2', 'data-testid': 'feed-lock-note', placeholder: t('feed.lockNotePlaceholder') });
  const prefill = start.hidden || start.computedKgDm == null ? '' : String(toDisplayValue(start.computedKgDm, WEIGHT, unitSys));
  const onHandIn = el('input', {
    type: 'number', min: '0', step: 'any', value: prefill, 'data-testid': 'feed-lock-onhand',
    'aria-label': t('feed.lockOnHandAria'),
  });
  const pricePrefill = price.perKgDm == null ? '' : String(toDisplayValue(price.perKgDm, PRICE, unitSys));
  const priceIn = el('input', {
    type: 'number', min: '0', step: 'any', value: pricePrefill, 'data-testid': 'feed-lock-price',
    'aria-label': t('feed.lockPriceAria'),
  });
  const node = el('div', { className: 'feed-lock-form', 'data-testid': 'feed-lock-form' }, [
    el('label', {}, [t(noteLabelKey), noteIn]),
  ]);
  if (start.hidden) {
    node.appendChild(el('div', { className: 'feed-forecast-headline', 'data-testid': 'feed-lock-count-hay' }, [t('feed.forecastCountHay')]));
    for (const blocker of start.blockers) {
      node.appendChild(el('div', { className: 'form-hint', 'data-testid': `feed-lock-reason-${blocker}` }, [blockerText(start, blocker)]));
    }
    node.appendChild(el('div', { className: 'form-hint', 'data-testid': 'feed-lock-onhand-required' }, [t('feed.lockOnHandRequired')]));
  } else {
    node.appendChild(el('div', { className: 'form-hint', 'data-testid': 'feed-lock-onhand-computed' }, [
      t('feed.lockOnHandComputed', { amount: formatMeasure(start.computedKgDm, 'weight', { unitSystem: unitSys }) }),
    ]));
  }
  node.appendChild(el('label', {}, [t('feed.lockOnHandLabel', { unit: shortUnit('weight', unitSys) }), onHandIn]));
  node.appendChild(el('label', {}, [t('feed.lockPriceLabel', { unit: shortUnit('weight', unitSys) }), priceIn]));
  node.appendChild(el('div', { className: 'form-hint', 'data-testid': 'feed-lock-price-hint' }, [
    price.perKgDm == null ? t('feed.lockPriceNone') : (price.usesFallback ? t('feed.costFallbackNote') : t('feed.lockPriceHint')),
  ]));

  function read() {
    const errors = [];
    const note = noteIn.value.trim();
    if (!note) errors.push('note_required');
    // Untouched = the computed figure exactly; typed = an override (the computed one is kept too).
    const computedKgDm = start.hidden ? null : start.computedKgDm;
    const overrideKg = onHandIn.value === prefill ? null : (onHandIn.value === '' ? '' : toStoredValue(num(onHandIn.value), WEIGHT, unitSys));
    const openingKgDm = resolveOpeningOnHand({ computedKgDm, overrideKgDm: overrideKg });
    if (openingKgDm == null) errors.push('opening_required');
    let priceKgDm = price.perKgDm;
    if (priceIn.value !== pricePrefill) {
      priceKgDm = priceIn.value === '' ? null : toStoredValue(num(priceIn.value), PRICE, unitSys);
      if (priceKgDm != null && (!Number.isFinite(priceKgDm) || priceKgDm < 0)) errors.push('price_invalid');
    }
    return { errors, values: { note, computedKgDm, openingKgDm, priceKgDm } };
  }
  return { node, read };
}

/**
 * Supersede the current lock (if any) and add a new one from `values`, with a full snapshot of
 * the plan and its rows. Order matters: the old lock is superseded first so the server's
 * one-current-lock-per-plan index never sees two.
 * @returns {object} the new lock record
 */
export function createPlanLock({ operationId, plan, rows, values, today = getLocalTodayStr() }) {
  if (!isPlanLockReleased()) throw new Error(t('feed.lockNotReleased'));
  if (plan.periodEnd < today) throw new Error(t('feed.lockPeriodOver'));
  // Rule (a): a snapshot holds amounts only, so a % (or blank) line must be converted first. Nothing is written.
  if (unconvertedPlanLines(rows).length) {
    const err = new Error(t('feed.lockError.percent_lines'));
    err.code = 'percent_lines';
    throw err;
  }
  const nowIso = new Date().toISOString();
  const previous = currentLock(getAll('storedFeedPlanLocks'), plan.id);
  const record = Lock.create({
    operationId,
    planId: plan.id,
    lockedAt: nowIso,
    lockDate: today,
    note: values.note,
    computedOnHandKgDm: values.computedKgDm,
    openingOnHandKgDm: values.openingKgDm,
    budgetPricePerKgDm: values.priceKgDm,
    planSnapshot: buildPlanSnapshot({ plan, rows, excludedIds: excludedBatchIds(getAll('batches')) }),
  });
  const check = Lock.validate(record);
  if (!check.valid) throw new Error(check.errors.map(c => t(`feed.lockError.${c}`)).join(' · '));
  if (previous) {
    update('storedFeedPlanLocks', previous.id, { supersededAt: nowIso, updatedAt: nowIso }, Lock.validate, Lock.toSupabaseShape, 'stored_feed_plan_locks');
  }
  add('storedFeedPlanLocks', record, Lock.validate, Lock.toSupabaseShape, 'stored_feed_plan_locks');
  return record;
}

export function lockErrorText(errors) {
  return errors.map(c => t(`feed.lockError.${c}`)).join(' · ');
}

let lockSheet = null;

/** Close the sheet and drop its form, so a later form (Change plan) never meets a stale copy. */
export function closePlanLockSheet() {
  if (lockSheet) lockSheet.close();
  const panel = document.getElementById('stored-feed-lock-sheet-panel');
  if (panel) clear(panel);
}

/** "Lock plan" sheet for an unlocked, saved plan whose period has not ended. */
export function openPlanLockSheet({ plan, rows, operationId }) {
  if (!isPlanLockReleased() || !plan) return;
  ensureSheetDOM({
    wrapId: 'stored-feed-lock-sheet-wrap', panelId: 'stored-feed-lock-sheet-panel', zIndex: 235,
    onBackdropClick: () => closePlanLockSheet(),
  });
  if (!lockSheet) lockSheet = new Sheet('stored-feed-lock-sheet-wrap');
  const panel = document.getElementById('stored-feed-lock-sheet-panel');
  if (!panel) return;
  clear(panel);
  const form = buildLockForm();
  const statusEl = el('div', { className: 'form-hint', 'data-testid': 'feed-lock-status' });
  panel.appendChild(el('h2', { className: 'wizard-step-title' }, [t('feed.lockPlan')]));
  panel.appendChild(el('div', { className: 'form-hint' }, [t('feed.lockHint')]));
  panel.appendChild(form.node);
  const blocked = unconvertedPlanLines(rows).length > 0;
  if (blocked) {
    panel.appendChild(el('div', { className: 'form-hint', role: 'alert', 'data-testid': 'feed-lock-percent-lines' }, [t('feed.lockError.percent_lines')]));
  }
  panel.appendChild(statusEl);
  panel.appendChild(el('div', { className: 'btn-row sheet-actions-sticky' }, [
    el('button', {
      className: 'btn btn-green', 'data-testid': 'feed-lock-save', disabled: blocked,
      onClick: () => {
        clear(statusEl);
        const { errors, values } = form.read();
        if (errors.length) {
          statusEl.appendChild(el('span', { 'data-testid': 'feed-lock-error' }, [lockErrorText(errors)]));
          return;
        }
        try {
          createPlanLock({ operationId, plan, rows, values });
          closePlanLockSheet();
        } catch (err) {
          statusEl.appendChild(el('span', { 'data-testid': 'feed-lock-error' }, [err.message]));
        }
      },
    }, [t('feed.lockConfirm')]),
    el('button', { className: 'btn btn-outline', 'data-testid': 'feed-lock-cancel', onClick: () => closePlanLockSheet() }, [t('action.cancel')]),
  ]));
  lockSheet.open();
}
