/**
 * @file Drop queued writes for one row so a later insert can replace them.
 * Lives in src/data so feature code never names the queue key (A4).
 */

const SYNC_QUEUE_KEY = '_sync_queue';

/**
 * Remove every queued write for `table` + `id`. Used when releasing a held
 * onboarding insert so an orphan update cannot 0-row / dead-letter first.
 * @returns {number} how many entries were dropped
 */
export function dropQueuedWritesForRow(table, id) {
  if (!table || id == null) return 0;
  let queue;
  try {
    const raw = localStorage.getItem(SYNC_QUEUE_KEY);
    queue = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(queue)) queue = [];
  } catch {
    return 0;
  }
  const kept = queue.filter(entry => !(entry.table === table && (entry.id === id || entry.record?.id === id)));
  const dropped = queue.length - kept.length;
  if (dropped) localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(kept));
  return dropped;
}
