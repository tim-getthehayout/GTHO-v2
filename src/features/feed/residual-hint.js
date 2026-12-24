/** Non-blocking hint when hay on this paddock was already marked residual. */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll } from '../../data/store.js';
import { isResidualRow } from '../../calcs/feed-residual.js';
import { formatShortDate } from '../../utils/date-format.js';
import { feedUnitLabel } from '../../utils/feed-units.js';

export function residualAlreadyLines(eventId, locationId, feedTypeId) {
  if (!eventId || !locationId || !feedTypeId) return [];
  const entries = getAll('eventFeedEntries');
  const checks = getAll('eventFeedChecks');
  return entries
    .filter(row => isResidualRow(row, { checks, entries })
      && row.eventId === eventId
      && row.locationId === locationId
      && row.feedTypeId === feedTypeId)
    .map(row => el('p', {
      className: 'form-hint',
      'data-testid': `residual-already-${feedTypeId}-${locationId}-${row.id}`,
    }, [t('pool.residualAlready', {
      qty: row.quantity,
      unit: row.unitSnapshot ? feedUnitLabel(row.unitSnapshot, row.quantity) : '',
      date: formatShortDate(row.date) || row.date,
    })]));
}
