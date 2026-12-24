/** @file #437 PR C3 (Q-C2 A, Q-C2-vis A) — read side of the Assistant activity list. Reads the farm's
 * own connector_calls / connector_gaps / connector_writes / connector_weekly_summaries through the
 * existing member SELECT policies (060). No new database object. This module never touches
 * connector_connections: the caller decides whether to resolve assistants (owner/admin only).
 * Browser only; the bot (gtho-mcp) never imports it. */

export const PAGE_SIZE = 50;
const WEEKLY_PAGE = 1000;
const WEEKLY_MAX_PAGES = 20;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Read tools: five PR B reads, the six PR C2 named reads (brief §4.1, §5) calc_catalog (OI-0297 P1)
 * and paddock_imported_fertility (OI-0306). */
export const READ_TOOLS = Object.freeze([
  'context', 'list_tables', 'describe', 'list', 'get',
  'animal_reproductive_evidence', 'open_animal_set', 'paddock_grazing_evidence',
  'paddock_readiness', 'feed_inventory', 'event_feed_outlook', 'calc_catalog', 'paddock_imported_fertility',
  'paddock_nutrient_deposition', 'herd_intake', 'stored_feed_budget',
  'group_metrics', 'farm_costs', 'milk_summary', 'paddock_fertility_response', 'hay_harvested_by_field',
]);
export const PREVIEW_TOOLS = Object.freeze(['insert', 'update', 'archive']);

const CALL_COLUMNS = 'id,tool,intent,status,error_code,result_summary,created_at';
const GAP_COLUMNS = 'id,call_id,asked,reason,created_at';
// Owner/admin only: members never request connection_id (defense in depth; Design 3729).
const CALL_COLUMNS_WITH_CONNECTION = 'id,connection_id,tool,intent,status,error_code,result_summary,created_at';
const GAP_COLUMNS_WITH_CONNECTION = 'id,connection_id,call_id,asked,reason,created_at';
const WRITE_COLUMNS = 'id,call_id,entity,row_id,op,before,after,created_at';
const WEEKLY_COLUMNS = 'week_start,tool,client,ok,errors,refused,commits,gaps';

/**
 * Brief §7.3 mapping. looked = successful read; previewed = insert/update/archive that returned a
 * preview; saved = successful commit; couldnt = any errored or refused call (an errored read counts,
 * a failed or stale commit, token_used). A call still `started`, and a successful report_gap /
 * file_feedback (the gap has its own row), are not an action row.
 * @returns {'looked'|'previewed'|'saved'|'couldnt'|null}
 */
export function categorizeCall(call) {
  if (call.status === 'error' || call.status === 'refused') return 'couldnt';
  if (call.status !== 'ok') return null;
  if (READ_TOOLS.includes(call.tool)) return 'looked';
  if (PREVIEW_TOOLS.includes(call.tool)) return 'previewed';
  if (call.tool === 'commit') return 'saved';
  return null;
}

function callItem(row) {
  const category = categorizeCall(row);
  if (!category) return null;
  const summary = row.result_summary && typeof row.result_summary === 'object' ? row.result_summary : {};
  return {
    kind: 'call', id: row.id, at: row.created_at, connectionId: row.connection_id ?? null,
    category, tool: row.tool, intent: row.intent ?? '', errorCode: row.error_code ?? null,
    table: typeof summary.table === 'string' ? summary.table : null, writes: [],
  };
}

function gapItem(row) {
  return {
    kind: 'gap', id: row.id, at: row.created_at, connectionId: row.connection_id ?? null,
    category: 'couldnt', tool: 'report_gap', asked: row.asked ?? '', reason: row.reason ?? '', writes: [],
  };
}

const newerFirst = (a, b) => (a.created_at === b.created_at ? (a.id < b.id ? 1 : -1) : (a.created_at < b.created_at ? 1 : -1));

/** Newest-first source with its own look-ahead buffer. Keyset on (created_at, id), so rows that share
 * a timestamp are neither lost nor repeated across pages. */
function makeSource(db, table, columns, { operationId, connectionId }) {
  const src = { buf: [], seen: new Set(), cursor: null, exhausted: false };
  src.fetchMore = async () => {
    if (src.exhausted) return;
    let q = db.from(table).select(columns).eq('operation_id', operationId);
    if (connectionId) q = q.eq('connection_id', connectionId);
    if (src.cursor) {
      const { at, id } = src.cursor;
      q = q.or(`created_at.lt.${at},and(created_at.eq.${at},id.lt.${id})`);
    }
    q = q.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(PAGE_SIZE);
    const { data, error } = await q;
    if (error) throw new Error(error.message || 'activity-read-failed');
    const rows = (data ?? []).filter((r) => !src.seen.has(r.id));
    for (const r of rows) src.seen.add(r.id);
    src.buf.push(...rows);
    const last = rows[rows.length - 1];
    if (!last || (data ?? []).length < PAGE_SIZE) src.exhausted = true;
    else src.cursor = { at: last.created_at, id: last.id };
  };
  src.peek = async () => {
    while (!src.buf.length && !src.exhausted) await src.fetchMore();
    return src.buf[0];
  };
  return src;
}

const isoDay = (iso) => String(iso).slice(0, 10);
const dayMs = (day) => Date.parse(`${isoDay(day)}T00:00:00Z`);

/**
 * Weekly summaries as list rows. The table has one row per (week, tool, client) and no
 * connection_id, so an owner/admin gets one row per week per client, and a member one row per week
 * summed across assistants. A week is listed only if it ends before the oldest raw row still kept
 * (raw rows already show the weeks inside the 90 days). Counts follow the same mapping as raw rows.
 * @param {object[]} rows connector_weekly_summaries rows
 * @param {{perClient: boolean, oldestRawAt: string|null}} opts
 */
export function buildWeeklyItems(rows, { perClient, oldestRawAt }) {
  const limit = oldestRawAt ? Date.parse(oldestRawAt) : Infinity;
  const groups = new Map();
  for (const r of rows) {
    const start = dayMs(r.week_start);
    if (!Number.isFinite(start) || start + WEEK_MS > limit) continue;
    const key = `${isoDay(r.week_start)}|${perClient ? r.client : ''}`;
    const g = groups.get(key) ?? {
      kind: 'week', id: `week:${key}`, weekStart: isoDay(r.week_start), client: perClient ? r.client : null,
      looked: 0, previewed: 0, saved: 0, couldnt: 0,
    };
    if (READ_TOOLS.includes(r.tool)) g.looked += r.ok ?? 0;
    else if (PREVIEW_TOOLS.includes(r.tool)) g.previewed += r.ok ?? 0;
    g.saved += r.commits ?? 0;
    g.couldnt += (r.errors ?? 0) + (r.refused ?? 0) + (r.gaps ?? 0);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => (a.weekStart === b.weekStart
    ? String(a.client).localeCompare(String(b.client)) : (a.weekStart < b.weekStart ? 1 : -1)));
}

/**
 * Newest-first merged feed: raw call rows and gap rows by time, then weekly summaries by week start.
 * `pull(n)` returns up to n rows and `done` once nothing is left.
 * @param {{db: object, operationId: string, connectionId?: string|null, perClient?: boolean}} deps
 *   perClient is true only for owners and admins: weekly rows stay per client, and the call and
 *   gap selects include connection_id. Members omit that column.
 */
export function createActivityFeed({ db, operationId, connectionId = null, perClient = false }) {
  const scope = { operationId, connectionId };
  // perClient is true only for owners and admins, who also get the assistant column.
  const callCols = perClient ? CALL_COLUMNS_WITH_CONNECTION : CALL_COLUMNS;
  const gapCols = perClient ? GAP_COLUMNS_WITH_CONNECTION : GAP_COLUMNS;
  const calls = makeSource(db, 'connector_calls', callCols, scope);
  const gaps = makeSource(db, 'connector_gaps', gapCols, scope);
  let oldestRawAt = null;
  let weekly = null; // null until the raw phase ends
  let weeklyOmitted = false;
  const ahead = [];

  async function nextRaw() {
    for (;;) {
      const [c, g] = [await calls.peek(), await gaps.peek()];
      if (!c && !g) return null;
      const takeCall = c && (!g || newerFirst(c, g) <= 0);
      const row = (takeCall ? calls : gaps).buf.shift();
      oldestRawAt = row.created_at;
      if (!takeCall) return gapItem(row);
      const item = callItem(row);
      if (item) return item;
    }
  }

  // Farm-wide oldest raw row. Used when a filter is on, so "would these weekly rows have
  // shown without the filter?" is not skewed by this assistant's shorter raw window.
  async function farmOldestRawAt() {
    const oldest = async (table) => {
      const { data, error } = await db.from(table).select('created_at')
        .eq('operation_id', operationId).order('created_at', { ascending: true }).limit(1);
      if (error) throw new Error(error.message || 'activity-read-failed');
      return data?.[0]?.created_at ?? null;
    };
    const [c, g] = await Promise.all([oldest('connector_calls'), oldest('connector_gaps')]);
    if (!c) return g;
    if (!g) return c;
    return c < g ? c : g;
  }

  async function loadWeekly() {
    const out = [];
    for (let page = 0; page < WEEKLY_MAX_PAGES; page += 1) {
      const { data, error } = await db.from('connector_weekly_summaries').select(WEEKLY_COLUMNS)
        .eq('operation_id', operationId).order('week_start', { ascending: false })
        .range(page * WEEKLY_PAGE, (page + 1) * WEEKLY_PAGE - 1);
      if (error) throw new Error(error.message || 'activity-read-failed');
      out.push(...(data ?? []));
      if ((data ?? []).length < WEEKLY_PAGE) break;
    }
    const cutoff = connectionId ? await farmOldestRawAt() : oldestRawAt;
    const items = buildWeeklyItems(out, { perClient, oldestRawAt: cutoff });
    // Weekly rows have no connection_id, so they are omitted under a filter; the UI
    // shows one muted note when any of those rows would have appeared without it.
    weeklyOmitted = Boolean(connectionId) && items.length > 0;
    return connectionId ? [] : items;
  }

  async function nextItem() {
    if (ahead.length) return ahead.shift();
    if (weekly === null) {
      const raw = await nextRaw();
      if (raw) return raw;
      weekly = await loadWeekly();
    }
    return weekly.shift() ?? null;
  }

  async function attachWrites(items) {
    const saved = items.filter((i) => i.kind === 'call' && i.category === 'saved');
    if (!saved.length) return;
    const { data, error } = await db.from('connector_writes').select(WRITE_COLUMNS)
      .eq('operation_id', operationId).in('call_id', saved.map((i) => i.id)).order('created_at', { ascending: true });
    if (error) throw new Error(error.message || 'activity-read-failed');
    const byCall = new Map(saved.map((i) => [i.id, i]));
    for (const w of data ?? []) byCall.get(w.call_id)?.writes.push(w);
  }

  return {
    async pull(n = PAGE_SIZE) {
      const items = [];
      while (items.length < n) {
        const item = await nextItem();
        if (!item) break;
        items.push(item);
      }
      const extra = await nextItem(); // look ahead so Show more appears only when rows remain
      if (extra) ahead.push(extra);
      await attachWrites(items);
      return { items, done: !extra, weeklyOmitted };
    },
  };
}
