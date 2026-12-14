/**
 * @file Stored-feed share of a day's intake (primitive id npk.storedShare),
 * the input for MAP-4 (OI-0306). Rules from the OI-0306 brief §4.1. Pure, no
 * store, no allocation of its own. MAP-4 (src/calcs/imported-fertility.js) calls it.
 */

/**
 * day: an allocation day record ({ need, hay, pasture, noPastureOnly, kind, pendingCheck }).
 * 1. noPastureOnly and a flagged window → 1, known (even with hay unknown).
 * 2. kind 'unknown' and not pending → null, unknown (never 0).
 * 3. pendingCheck → 0, pending.
 * 4. else min(1, hay ÷ (hay + pasture)); hay + pasture = 0 → 0, known.
 * 5. A flagged window beside grazing uses rule 4 on the event-day record.
 * @returns {{ s: number|null, state: 'known'|'unknown'|'pending' }}
 */
export function storedShareOfDay(day, { isFlaggedWindow = false } = {}) {
  if (!day) return { s: null, state: 'unknown' };
  if (day.noPastureOnly && isFlaggedWindow) return { s: 1, state: 'known' };
  if (day.kind === 'unknown' && !day.pendingCheck) return { s: null, state: 'unknown' };
  if (day.pendingCheck) return { s: 0, state: 'pending' };
  const hay = Number(day.hay) || 0;
  const pasture = Number(day.pasture) || 0;
  const total = hay + pasture;
  if (!(total > 0)) return { s: 0, state: 'known' };
  return { s: Math.min(1, hay / total), state: 'known' };
}
