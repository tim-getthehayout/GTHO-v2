/** Recognize a feed-check residual row. Must not import feed-pools (that module imports this one). */

/**
 * A residual row is the hay a feed check left on its own paddock.
 * It is a pool removal aimed at the same event, whose transfer id is that
 * event's check, with no paired pool_carry (a real move always writes both).
 * @param {object} entry
 * @param {{ checks?: object[], entries?: object[] }} scope
 */
export function isResidualRow(entry, { checks = [], entries = [] } = {}) {
  if (!entry || entry.kind !== 'pool_removal') return false;
  if (entry.destinationType !== 'event') return false;
  if (!entry.destinationEventId || entry.destinationEventId !== entry.eventId) return false;
  if (!entry.transferId) return false;
  const owns = (checks || []).some(row => row && row.id === entry.transferId && row.eventId === entry.eventId);
  if (!owns) return false;
  return !(entries || []).some(row => row && row.kind === 'pool_carry' && row.transferId === entry.transferId);
}
