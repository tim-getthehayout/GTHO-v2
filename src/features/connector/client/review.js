/** @file #437 PR C2 (#561, brief §7.3/§7.4) — the hidden reviewer read. Calls the existing
 * connector_review_calls(p_operation_id, p_from, p_to, p_limit) RPC and nothing else; a 42501
 * means "Not available" and nothing more. No new DB object.
 *
 * The RPC returns either the full row (a member of the farm, or a farm that opted in) or the
 * redacted shape (intent_redacted and connector_shape placeholders). It does not say which, so the
 * banner is read from the rows themselves (see classifyRows). */
export const DEFAULT_REVIEW_DAYS = 30;
export const DEFAULT_REVIEW_LIMIT = 200;
export const MAX_REVIEW_LIMIT = 500;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PLACEHOLDERS = new Set(['<text>', '<number>', '<bool>']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ReviewError extends Error {
  constructor(code) { super(code); this.code = code; }
}

const validDate = (s) => DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
  && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

function shiftDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Instant of local midnight for a YYYY-MM-DD calendar day in `timeZone`.
 * The reviewer's device timezone is the default (Intl), because this route
 * cannot read another farm's operations.timezone.
 */
export function localMidnightIso(dateStr, timeZone, offsetDays = 0) {
  const ymd = offsetDays ? shiftDays(dateStr, offsetDays) : dateStr;
  const [y, m, d] = ymd.split('-').map(Number);
  // Walk a UTC guess until the zoned calendar day and clock are midnight of ymd.
  // Noon UTC of that date is always on the intended civil day in real timezones.
  let ms = Date.UTC(y, m - 1, d, 12, 0, 0);
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  const partsOf = (t) => {
    const o = {};
    for (const p of fmt.formatToParts(new Date(t))) if (p.type !== 'literal') o[p.type] = p.value;
    return o;
  };
  for (let i = 0; i < 8; i++) {
    const p = partsOf(ms);
    const got = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    const want = Date.UTC(y, m - 1, d, 0, 0, 0);
    const next = ms + (want - got);
    if (next === ms) break;
    ms = next;
  }
  return new Date(ms).toISOString();
}

function reviewerTimeZone(override) {
  if (override) return override;
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; }
  catch { return 'UTC'; }
}

/** Parse the hash query of #/assistant-activity/review?farm=<id>&from=&to=&limit= */
export function parseReviewParams(hash) {
  const q = String(hash ?? '').split('?')[1] ?? '';
  const p = new URLSearchParams(q);
  return { farm: p.get('farm'), from: p.get('from'), to: p.get('to'), limit: p.get('limit') };
}

/**
 * Defaults: from = today minus 30 days, to = today, limit 200. Overrides must be valid or they fall
 * back to the default. `to` is a calendar day and includes that whole day (the RPC's p_to is
 * exclusive, so the bound sent is local midnight at the start of the day after `to`).
 * Bounds are local-midnight instants in the reviewer's timezone (not UTC midnights), so a late
 * evening call on `to` stays inside the window.
 * @param {{from?: string|null, to?: string|null, limit?: string|number|null}} params
 * @param {string} today YYYY-MM-DD (the reviewer's local date)
 * @param {{timeZone?: string}} [opts]
 */
export function resolveReviewWindow(params, today, opts = {}) {
  const to = params?.to && validDate(params.to) ? params.to : today;
  let from = params?.from && validDate(params.from) ? params.from : shiftDays(today, -DEFAULT_REVIEW_DAYS);
  if (from > to) from = to;
  const asked = Number.parseInt(params?.limit ?? '', 10);
  const limit = Number.isFinite(asked) && asked > 0 ? Math.min(asked, MAX_REVIEW_LIMIT) : DEFAULT_REVIEW_LIMIT;
  const timeZone = reviewerTimeZone(opts.timeZone);
  return {
    from, to, limit, timeZone,
    pFrom: localMidnightIso(from, timeZone),
    pTo: localMidnightIso(to, timeZone, 1),
  };
}

export const isReviewFarmId = (id) => typeof id === 'string' && UUID_RE.test(id);

function leaves(value, out = []) {
  if (value === null || value === undefined) return out;
  if (Array.isArray(value)) { for (const v of value) leaves(v, out); return out; }
  // connector_shape adds a numeric "__count" next to the first element of an array; it is not a value.
  if (typeof value === 'object') { for (const [k, v] of Object.entries(value)) if (k !== '__count') leaves(v, out); return out; }
  out.push(value);
  return out;
}

/** 'redacted' | 'full' | 'unknown' for one row. A real value is a string that is not a
 *  placeholder, a number or a boolean; the redacted shape holds only placeholders. */
export function classifyRow(row) {
  const all = [...leaves(row?.args), ...leaves(row?.result_summary), ...leaves(row?.error_message)];
  if (all.some((v) => !(typeof v === 'string' && PLACEHOLDERS.has(v)))) return 'full';
  if (typeof row?.intent === 'string' && typeof row?.intent_redacted === 'string' && row.intent !== row.intent_redacted) return 'full';
  if (all.length > 0) return 'redacted';
  return 'unknown';
}

/** The banner: Full if any row shows a real value; else Redacted if any row shows placeholders;
 *  else null (nothing to tell them apart, e.g. no rows). */
export function classifyRows(rows) {
  const kinds = rows.map(classifyRow);
  if (kinds.includes('full')) return 'full';
  if (kinds.includes('redacted')) return 'redacted';
  return null;
}

let testClient = null;
export function _setReviewClient(client) { testClient = client; }

/** @returns {Promise<{status: 'ok', rows: object[], banner: 'full'|'redacted'|null} | {status: 'unavailable'}>} */
export async function fetchReviewCalls(operationId, window, deps = {}) {
  const db = deps.client ?? testClient ?? (await import('../../../data/supabase-client.js')).supabase;
  if (!db) throw new ReviewError('offline');
  const { data, error } = await db.rpc('connector_review_calls', {
    p_operation_id: operationId, p_from: window.pFrom, p_to: window.pTo, p_limit: window.limit,
  });
  if (error) {
    if (error.code === '42501') return { status: 'unavailable' };
    throw new ReviewError(error.code ?? 'review-failed');
  }
  const rows = Array.isArray(data) ? data : [];
  return { status: 'ok', rows, banner: classifyRows(rows) };
}
