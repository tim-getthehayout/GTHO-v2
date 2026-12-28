/** @file Newest-first order for the Event Detail feed history lists. */

import { rowInstant } from '../../utils/date-utils.js';

/**
 * Date key for history order. Current rows store `date`.
 * Old local check rows may only have `checkDate` or `createdAt`.
 * @param {object} row
 * @returns {string}
 */
function historyDate(row) {
  return row?.date || row?.checkDate || row?.createdAt || '';
}

/**
 * Newest first for a feed entry or a parent feed check.
 * 1. rowInstant descending (a missing or blank time is noon).
 * 2. createdAt descending.
 * 3. id descending.
 * Returns 0 when every key ties, so a stable sort keeps the original order.
 * Does not mutate either record. For a check's item rows, pass the parent checks:
 * rows of one check tie and stay in their existing order.
 * @param {object} a
 * @param {object} b
 * @returns {number}
 */
export function compareFeedHistoryNewestFirst(a, b) {
  const byInstant = rowInstant(historyDate(b), b?.time).localeCompare(rowInstant(historyDate(a), a?.time));
  if (byInstant !== 0) return byInstant;
  const byCreated = String(b?.createdAt || '').localeCompare(String(a?.createdAt || ''));
  if (byCreated !== 0) return byCreated;
  return String(b?.id || '').localeCompare(String(a?.id || ''));
}
