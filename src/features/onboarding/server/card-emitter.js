/**
 * @file #437 PR D Phase 2 D3a — card emission (brief §4.5, §13.2 seams 3 and 5; Design ruling 3).
 * The ONLY place a row set is split into runs of at most 400 rows and the ONLY place
 * source_document is built. Runs are fixed over the includable rows (to add, or unticked by the
 * farmer) so unticking rows never moves a row to another card. Cards are built lazily: one card
 * per request, each with a fresh preview token.
 */
export const CARD_ROWS = 400;
const SOURCE_MAX = 120;

/** §4.5: "<file label> rows <a>–<b>" (photos and PDF pages arrive with D3b/D3c), 120 characters at most. */
export function sourceLabel(label, { first, last } = {}) {
  const suffix = first ? ' rows ' + first + '–' + last : '';
  const room = SOURCE_MAX - suffix.length;
  return String(label ?? '').trim().slice(0, Math.max(1, room)) + suffix;
}

/** The fixed runs: [[entry…] up to 400 each] over the includable rows, in file order. */
export function planRuns(rowSet, size = CARD_ROWS) {
  const includable = rowSet.filter((r) => r.status === 'new' || r.status === 'removed');
  const runs = [];
  for (let i = 0; i < includable.length; i += size) runs.push(includable.slice(i, i + size));
  return runs;
}

/**
 * Card k (1-based) of the plan: the rows to send to bulk_insert (resolved by the caller), the
 * unticked rows of this run, its source_document and "card k of n". The duplicate and needs-attention
 * lists ride on card 1 only.
 */
export function cardOf(rowSet, k, { label, size = CARD_ROWS } = {}) {
  const runs = planRuns(rowSet, size);
  const total = runs.length;
  if (!Number.isInteger(k) || k < 1 || k > Math.max(total, 1)) return null;
  const run = runs[k - 1] ?? [];
  const include = run.filter((r) => r.status === 'new');
  const first = run[0]?.row ?? null;
  const last = run[run.length - 1]?.row ?? null;
  return {
    card: k, total_cards: total,
    include, unticked: run.filter((r) => r.status === 'removed'),
    already: k === 1 ? rowSet.filter((r) => r.status === 'duplicate-of-existing') : [],
    left_out: k === 1 ? rowSet.filter((r) => r.status === 'needs-attention') : [],
    source_document: sourceLabel(label, first ? { first, last } : {}),
    run_rows: run.map((r) => r.row),
  };
}

/** Merges this card's unticked rows into the mapping's left_out_rows (seam 7). */
export function mergeLeftOut(previous, runRows, untickedNow) {
  const inRun = new Set(runRows);
  const keep = (previous ?? []).filter((r) => !inRun.has(r));
  const now = (untickedNow ?? []).filter((r) => inRun.has(r));
  return [...new Set([...keep, ...now])].sort((a, b) => a - b);
}
