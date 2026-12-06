/** @file #655 (OI-0295 R7) — the measured run-out line, shared by the Home card
 * (and Field mode) and Event Detail. Amber text, farm units, no clock time, and
 * NOT the calculated-days caption (this line is measured, not a model estimate).
 * The calculated days left everywhere else are unchanged.
 */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { formatMeasure } from '../../utils/units.js';
import { computeEventDmiActual, projectMeasuredRunout } from '../../calcs/event-dmi-actual.js';
import { buildDmi8ChartContext } from './dmi-chart-context.js';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Sun Dec 6": weekday + short date in the local zone, no clock time. */
export function formatRunoutDate(date) {
  return `${WEEKDAYS[date.getDay()]} ${MONTHS[date.getMonth()]} ${date.getDate()}`;
}

/** The line's text, or null when the projection does not show. */
export function measuredRunoutText(runout, unitSystem) {
  if (!runout?.show) return null;
  const date = formatRunoutDate(runout.runOutAt);
  if (runout.alreadyPast) return t('dmi.runoutPast', { date });
  const pct = Math.round(Math.abs(runout.overPct));
  const gap = t(runout.overPct >= 0 ? 'dmi.runoutOverTarget' : 'dmi.runoutUnderTarget', { pct });
  const rate = formatMeasure(runout.hayKgPerDay, 'weight', { unitSystem, decimals: 0 });
  return t('dmi.runoutFuture', { rate: `${rate}/day`, gap, date });
}

/**
 * @param {string} eventId
 * @param {{ today: string, unitSystem: string, testId: string, now?: number|Date, actual?: object, ctx?: object }} opts
 *   `actual` / `ctx` let a caller that already computed them reuse the result.
 * @returns {HTMLElement|null}
 */
export function renderMeasuredRunoutLine(eventId, { today, unitSystem, testId, now, actual, ctx } = {}) {
  const context = ctx || buildDmi8ChartContext(eventId);
  if (!context) return null;
  const result = actual || computeEventDmiActual(context, { today });
  const text = measuredRunoutText(projectMeasuredRunout(result, context, { now }), unitSystem);
  if (!text) return null;
  return el('div', {
    className: 'event-feed-runout',
    'data-testid': testId,
    'data-amber': 'true',
    style: { fontSize: '12px', fontWeight: '500', color: 'var(--color-amber-dark, #92400E)', marginBottom: 'var(--space-1)' },
  }, [text]);
}
