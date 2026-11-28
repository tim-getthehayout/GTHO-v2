/**
 * @file #377 slice 2a — $ text (D5), the price note and the pace badge (O) on
 * the Feed screen's stored-feed plan card. Math lives in
 * `src/calcs/stored-forage-cost.js`; window choice is the run-rate panel's
 * device-remembered 7/14/30/60 pill (one window per device, N–S).
 */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { formatMeasure, convert, shortUnit } from '../../utils/units.js';
import { RUN_RATE_WINDOWS } from '../../calcs/feed-run-rate.js';
import { computeStoredForagePace } from '../../calcs/stored-forage-cost.js';
import { getRunRateDays, setRunRateDays } from './run-rate-panel.js';

/** Whole dollars, "−" for negatives: "$1,234" / "−$56". */
export function formatDollars(value) {
  if (value == null || !Number.isFinite(value)) return null;
  const n = Math.round(value);
  const abs = `$${Math.abs(n).toLocaleString('en-US')}`;
  return n < 0 ? `\u2212${abs}` : abs;
}

/** " (≈ $1,234)" or '' when the $ is unknown. */
export function dollarsSuffix(value) {
  const text = formatDollars(value);
  return text ? ` (${t('feed.costApprox', { amount: text })})` : '';
}

/** "$0.056/lb DM" (imperial) or "$0.123/kg DM" (metric). */
export function priceText(perKgDm, unitSys) {
  if (perKgDm == null || !Number.isFinite(perKgDm)) return null;
  // $/lb = $/kg × kg per lb (shared OI-0278 converter).
  const perUnit = unitSys === 'imperial' ? perKgDm * convert(1, 'weight', 'toMetric') : perKgDm;
  const decimals = perUnit < 1 ? 3 : 2;
  return t('feed.costPerDmUnit', { price: `$${perUnit.toFixed(decimals)}`, unit: shortUnit('weight', unitSys) });
}

/** Where the $ on eaten and savings comes from, with the fallback note. */
export function renderPriceNote(cost, unitSys) {
  if (!cost) return null;
  if (cost.perKgDm == null) {
    return el('div', { className: 'form-hint', 'data-testid': 'feed-plan-price' }, [t('feed.costPriceUnknown')]);
  }
  const key = cost.priceSource === 'fed' ? 'feed.costPriceFed' : 'feed.costPriceOnHand';
  const parts = [t(key, { price: priceText(cost.perKgDm, unitSys) })];
  if (cost.usesFallback) parts.push(t('feed.costFallbackNote'));
  return el('div', { className: 'form-hint', 'data-testid': 'feed-plan-price' }, [parts.join(' · ')]);
}

/** Fed text for a bucket: "Fed: 1,200 lb (≈ $67)" / unknown / partly unpriced. */
export function fedText(bucketCost, unitSys) {
  if (!bucketCost) return null;
  if (bucketCost.fedKg == null) {
    return `${t('feed.planFed')}: ${t('feed.planFedUnknown', { count: bucketCost.fedUnknownRows })}`;
  }
  let text = `${t('feed.planFed')}: ${formatMeasure(bucketCost.fedKg, 'weight', { unitSystem: unitSys })}${dollarsSuffix(bucketCost.fedCost)}`;
  if (bucketCost.fedCost != null && bucketCost.fedUnpricedKg > 1e-9) {
    text += ` · ${t('feed.costPartlyUnpriced', { amount: formatMeasure(bucketCost.fedUnpricedKg, 'weight', { unitSystem: unitSys }) })}`;
  }
  return text;
}

const PACE_COLORS = { green: 'var(--green)', amber: 'var(--amber)' };

function perDay(kg, unitSys) {
  return `${formatMeasure(kg, 'weight', { unitSystem: unitSys })}${t('feed.runRatePerDay')}`;
}

/**
 * Pace badge: eaten/day vs planned/day (coloured), fed/day beside it (no
 * colour), and the 7/14/30/60 pills. `input` is
 * `{ plan, rows, eatenByDate, fedByDate, today }`. `pills: false` (#377
 * scorecard) leaves the window to the run-rate panel's pills beside it.
 */
export function renderPaceBlock(input, unitSys, { pills: showPills = true } = {}) {
  if (!input?.plan) return null;
  const days = getRunRateDays();
  const pace = computeStoredForagePace({ ...input, days });
  if (pace.status === 'not_started') return null;
  const box = el('div', { className: 'feed-pace', 'data-testid': 'feed-pace' });
  const pills = el('div', { className: 'feed-pace-pills' }, RUN_RATE_WINDOWS.map(n => el('button', {
    type: 'button',
    className: `btn btn-xs ${n === days ? 'btn-green' : 'btn-outline'}`,
    'data-testid': `feed-pace-pill-${n}`,
    'aria-pressed': n === days ? 'true' : 'false',
    onClick: () => { setRunRateDays(n); box.replaceWith(renderPaceBlock(input, unitSys)); },
  }, [t('feed.runRatePill', { days: n })])));
  box.appendChild(el('div', { className: 'feed-pace-head' }, [
    el('div', { className: 'feed-plan-stat-label' }, [
      showPills ? t('feed.paceTitle') : t('feed.paceTitleDays', { days: pace.windowDays }),
    ]),
    showPills ? pills : null,
  ]));

  let badgeText;
  if (pace.status === 'no_checks') badgeText = t('feed.paceNoChecks', { days: pace.windowDays });
  else if (pace.status === 'nothing_planned') badgeText = t('feed.paceNothingPlanned');
  else badgeText = t('feed.paceBadge', { pct: Math.round(pace.pct) });
  box.appendChild(el('span', {
    className: `feed-pace-badge feed-pace-badge--${pace.tone}`,
    'data-testid': 'feed-pace-badge',
    'data-tone': pace.tone,
    style: { color: PACE_COLORS[pace.tone] || 'var(--text2)' },
  }, [badgeText]));
  box.appendChild(el('span', { className: 'feed-pace-fed', 'data-testid': 'feed-pace-fed' }, [
    ` · ${pace.fedUnknown ? t('feed.paceFedUnknown') : t('feed.paceFed', { amount: perDay(pace.fedPerDayKg, unitSys) })}`,
  ]));
  if (pace.status !== 'no_checks') {
    box.appendChild(el('div', { className: 'form-hint', 'data-testid': 'feed-pace-detail' }, [
      t('feed.paceDetail', {
        eaten: perDay(pace.eatenPerDayKg, unitSys),
        planned: perDay(pace.plannedPerDayKg, unitSys),
        counted: pace.countedDays,
        days: pace.windowDays,
      }),
    ]));
  }
  return box;
}
