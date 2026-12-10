/**
 * @file #437 PR C3 (T15, Q-C2 A, Q-C2-vis A) — read-only Assistant activity list. Fake PostgREST
 * client that applies the operation_id scope the member SELECT policies enforce; synthetic ids.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

const { setLocale } = await import('../../../src/i18n/i18n.js');
const enLocale = (await import('../../../src/i18n/locales/en.json')).default;
const { renderAssistantActivitySection, renderAssistantActivityScreen, ASSISTANT_ACTIVITY_ROUTE, isConnectorWritesReleased, canSeeAssistant } = await import('../../../src/features/connector/activity-list.js');
const { TOOL_NAMES } = await import('../../../src/features/connector/server/tools.js');
const { categorizeCall, buildWeeklyItems, createActivityFeed, READ_TOOLS } = await import('../../../src/features/connector/activity-data.js');

const OP = '00000000-0000-4000-8000-0000000072aa';
const OTHER_OP = '00000000-0000-4000-8000-0000000072ab';
const C1 = '00000000-0000-4000-8000-0000000072c1';
const C2 = '00000000-0000-4000-8000-0000000072c2';
const COTHER = '00000000-0000-4000-8000-0000000072c9';
const flush = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => setTimeout(r, 0)); };

beforeAll(() => setLocale('en', enLocale));
beforeEach(() => { document.body.innerHTML = ''; });

/** Chainable fake of supabase-js .from(...).select(...)... that records every read. */
function fakeDb(tables) {
  const log = [];
  return {
    log,
    from(table) {
      const filters = []; const ins = []; let lte = null; let orStr = null; let orderCols = []; let lim = null; let rng = null; let columns = null;
      const q = {
        select(cols) { columns = cols; return q; },
        eq(col, val) { filters.push([col, val]); return q; },
        in(col, vals) { ins.push([col, vals]); return q; },
        lte(col, val) { lte = [col, val]; return q; },
        or(str) { orStr = str; return q; },
        order(col, { ascending }) { orderCols.push([col, ascending]); return q; },
        limit(n) { lim = n; return q; },
        range(a, b) { rng = [a, b]; return q; },
        then(resolve, reject) {
          log.push({ table, columns, filters: [...filters], ins: [...ins] });
          let rows = (tables[table] ?? []).filter((r) => filters.every(([c, v]) => r[c] === v) && ins.every(([c, vs]) => vs.includes(r[c])));
          if (orStr) {
            const m = /^created_at\.lt\.(.+),and\(created_at\.eq\.(.+),id\.lt\.(.+)\)$/.exec(orStr);
            rows = rows.filter((r) => r.created_at < m[1] || (r.created_at === m[2] && r.id < m[3]));
          }
          if (lte) rows = rows.filter((r) => r[lte[0]] <= lte[1]);
          for (const [col, asc] of [...orderCols].reverse()) rows = [...rows].sort((a, b) => (a[col] === b[col] ? 0 : (a[col] < b[col] ? -1 : 1) * (asc ? 1 : -1)));
          if (rng) rows = rows.slice(rng[0], rng[1] + 1);
          if (lim !== null) rows = rows.slice(0, lim);
          return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
        },
      };
      return q;
    },
  };
}

let seq = 0;
const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const at = (min) => new Date(Date.UTC(2026, 11, 4, 12, 0, 0) - min * 60000).toISOString();
const call = (o) => ({ id: id(), operation_id: OP, connection_id: C1, tool: 'list', intent: 'check', status: 'ok', error_code: null, result_summary: { tool: 'list', table: 'animals', rows: 3 }, created_at: at(1), ...o });

function connections() {
  return [
    { id: C1, label: 'Farm Assistant', client: 'grok_bot', access_level: 'can_save', member_name: 'Pat Owner', revoked_at: null },
    { id: C2, label: 'Barn Helper', client: 'other', access_level: 'look_only', member_name: 'Tay Team', revoked_at: null },
  ];
}

function baseTables() {
  const saveCall = call({ id: id(), tool: 'commit', created_at: at(2), result_summary: { tool: 'commit', table: 'animals', rows: 1 } });
  return {
    connector_calls: [
      call({ tool: 'list_tables', created_at: at(1) }),
      saveCall,
      call({ tool: 'insert', created_at: at(3) }),
      call({ tool: 'query_missing', status: 'ok', created_at: at(4) }),
      call({ tool: 'list', status: 'error', error_code: 'validation', created_at: at(5) }),
      call({ tool: 'update', status: 'refused', error_code: 'look_only', created_at: at(6), connection_id: C2 }),
      call({ tool: 'commit', status: 'error', error_code: 'token_used', created_at: at(7), connection_id: C2 }),
      call({ tool: 'report_gap', status: 'ok', created_at: at(8) }),
      call({ tool: 'list', status: 'started', created_at: at(9) }),
      call({ operation_id: OTHER_OP, connection_id: COTHER, tool: 'list', created_at: at(0), intent: 'OTHER FARM SECRET' }),
    ],
    connector_gaps: [
      { id: id(), operation_id: OP, connection_id: C2, call_id: null, asked: 'Soil test history', reason: 'No such table', created_at: at(8) },
      { id: id(), operation_id: OTHER_OP, connection_id: COTHER, call_id: null, asked: 'OTHER FARM GAP', reason: 'x', created_at: at(0) },
    ],
    connector_writes: [
      { id: id(), call_id: saveCall.id, operation_id: OP, entity: 'animals', row_id: id(), op: 'update', before: { name: 'Bessie', tag: '12', updated_at: 'x' }, after: { name: 'Bess', tag: '12', updated_at: 'y' }, created_at: at(2) },
    ],
    connector_weekly_summaries: [],
  };
}

// OI-0307: the list lives on the screen `#/settings/assistant-activity`; the list cases run there.
async function mount(role, tables, deps = {}) {
  const api = deps.api ?? { list: vi.fn(async () => ({ connections: connections() })) };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const section = await renderAssistantActivityScreen(container, { operationId: OP, getRole: async () => role, db: fakeDb(tables), api, ...deps });
  await flush();
  return { section, api };
}
const rows = (s) => [...s.querySelectorAll('[data-testid="activity-row"]')];

describe('T15 mapping', () => {
  it('maps calls to looked / previewed / saved / couldn\'t do', () => {
    const c = (tool, status) => categorizeCall({ tool, status });
    expect(c('list_tables', 'ok')).toBe('looked');
    expect(c('list', 'ok')).toBe('looked');
    for (const tool of READ_TOOLS) expect(c(tool, 'ok')).toBe('looked');
    expect(c('paddock_readiness', 'ok')).toBe('looked');
    for (const tool of ['insert', 'update', 'archive']) expect(c(tool, 'ok')).toBe('previewed');
    expect(c('commit', 'ok')).toBe('saved');
    expect(c('list', 'error')).toBe('couldnt'); // an errored read counts
    expect(c('describe', 'refused')).toBe('couldnt');
    expect(c('insert', 'refused')).toBe('couldnt'); // refused preview
    expect(c('commit', 'error')).toBe('couldnt'); // failed, stale or token_used
    expect(c('report_gap', 'ok')).toBeNull(); // the gaps row is the action
    expect(c('file_feedback', 'ok')).toBeNull();
    expect(c('list', 'started')).toBeNull();
  });
});

describe('T15 mapping follows the registered tools', () => {
  it('every gtho-mcp tool other than report_gap / file_feedback is looked, previewed or saved when it succeeds', () => {
    const unclassified = TOOL_NAMES.filter((tool) => categorizeCall({ tool, status: 'ok' }) === null);
    expect(unclassified.sort()).toEqual(['file_feedback', 'report_gap']);
    for (const tool of TOOL_NAMES) expect(categorizeCall({ tool, status: 'error' })).toBe('couldnt');
  });
});

describe('T15 member view (Q-C2-vis A)', () => {
  it('shows only the farm\'s rows with no assistant column, filter, connection id or connections call', async () => {
    const { section, api } = await mount('team_member', baseTables(), { releasedCeiling: 64 });
    expect(section.querySelector('h3').textContent).toBe('Assistant activity');
    const list = rows(section);
    expect(list.map((r) => r.dataset.category)).toEqual(['looked', 'saved', 'previewed', 'couldnt', 'couldnt', 'couldnt', 'couldnt']);
    expect(api.list).not.toHaveBeenCalled();
    expect(section.querySelector('[data-testid="activity-filter"]')).toBeNull();
    expect(section.querySelector('[data-testid="activity-assistant"]')).toBeNull();
    const text = section.textContent;
    for (const bad of [C1, C2, COTHER, 'Farm Assistant', 'Barn Helper', 'Pat Owner', 'Tay Team', 'OTHER FARM']) expect(text).not.toContain(bad);
    expect(text).not.toContain(enLocale.connector.accessCanSave);
    expect(list[0].textContent).toContain('Assistant looked');
    expect(list[0].textContent).toContain('list_tables');
  });

  it('shows before and after for a save, and the gap row as couldn\'t do', async () => {
    const { section } = await mount('team_member', baseTables());
    const saved = rows(section).find((r) => r.dataset.category === 'saved');
    expect(saved.querySelector('[data-testid="activity-before-after"]')).not.toBeNull();
    expect(saved.textContent).toContain('animals · update');
    expect(saved.textContent).toContain('name: Bessie → Bess');
    expect(saved.textContent).not.toContain('tag:'); // unchanged
    expect(saved.textContent).not.toContain('updated_at');
    expect(rows(section).some((r) => r.textContent.includes('Soil test history'))).toBe(true);
  });

  it('a read with no rows says so; an unknown role (non-member, bot) renders nothing', async () => {
    const empty = await mount('team_member', { connector_calls: [], connector_gaps: [], connector_writes: [], connector_weekly_summaries: [] });
    expect(empty.section.querySelector('[data-testid="activity-empty"]').textContent).toBe('No assistant activity yet.');
    document.body.innerHTML = '';
    for (const role of [null, 'bot', undefined]) {
      const { section } = await mount(role, baseTables());
      expect(section.isConnected).toBe(false);
      expect(section.textContent).not.toContain('Assistant looked');
    }
  });
});

describe('T15 owner and admin view', () => {
  it('shows the assistant (label, level, member) and the filter, resolved via the connections list', async () => {
    for (const role of ['owner', 'admin']) {
      document.body.innerHTML = '';
      const { section, api } = await mount(role, baseTables(), { releasedCeiling: 64 });
      expect(api.list).toHaveBeenCalledWith(OP);
      expect(section.querySelector('[data-testid="activity-filter"]')).not.toBeNull();
      const first = rows(section)[0].querySelector('[data-testid="activity-assistant"]').textContent;
      expect(first).toContain('Farm Assistant');
      expect(first).toContain(enLocale.connector.accessCanSave);
      expect(first).toContain('For Pat Owner');
      expect(section.textContent).not.toContain(C1); // no id even for owners
      expect(section.textContent).not.toContain('OTHER FARM');
    }
  });

  it('hides level and member until schema 64 is released, but still names the assistant', async () => {
    const { section } = await mount('owner', baseTables(), { releasedCeiling: 62 });
    const first = rows(section)[0].querySelector('[data-testid="activity-assistant"]').textContent;
    expect(first).toContain('Farm Assistant');
    expect(first).not.toContain(enLocale.connector.accessCanSave);
    expect(first).not.toContain('Pat Owner');
  });

  it('filters by assistant; filtered empty state; filter reads are scoped to the connection', async () => {
    const tables = baseTables();
    tables.connector_calls = tables.connector_calls.filter((c) => c.connection_id !== C2);
    tables.connector_gaps = [];
    const db = fakeDb(tables);
    const section = await renderAssistantActivityScreen(document.body, { operationId: OP, getRole: async () => 'owner', db, api: { list: async () => ({ connections: connections() }) } });
    document.body.appendChild(section);
    await flush();
    const filter = section.querySelector('[data-testid="activity-filter"]');
    expect([...filter.options].map((o) => o.textContent)).toEqual(['All assistants', 'Farm Assistant', 'Barn Helper']);
    filter.value = C2;
    filter.dispatchEvent(new Event('change'));
    await flush();
    expect(section.querySelector('[data-testid="activity-empty"]').textContent).toBe('No activity for this assistant.');
    expect(section.querySelector('[data-testid="activity-weekly-filter-note"]')).toBeNull();
    expect(db.log.filter((l) => l.table === 'connector_calls').some((l) => l.filters.some(([c, v]) => c === 'connection_id' && v === C2))).toBe(true);
    filter.value = C1;
    filter.dispatchEvent(new Event('change'));
    await flush();
    expect(rows(section).length).toBeGreaterThan(0);
  });

  it('a failed connections call leaves the list working with a generic Assistant and no filter', async () => {
    const { section } = await mount('admin', baseTables(), { api: { list: async () => { throw new Error('nope'); } } });
    expect(section.querySelector('[data-testid="activity-filter"]')).toBeNull();
    expect(rows(section)[0].querySelector('[data-testid="activity-assistant"]').textContent).toContain('Assistant');
    expect(rows(section).length).toBeGreaterThan(0);
  });
});

describe('T15 weekly summaries', () => {
  const W = (week_start, tool, client, o = {}) => ({ operation_id: OP, week_start, tool, client, ok: 0, errors: 0, refused: 0, commits: 0, gaps: 0, ...o });
  const weekly = () => [
    W('2026-08-03', 'list', 'grok_bot', { ok: 5 }),
    W('2026-08-03', 'feed_inventory', 'other', { ok: 2 }),
    W('2026-08-03', 'insert', 'grok_bot', { ok: 3 }),
    W('2026-08-03', 'commit', 'grok_bot', { ok: 2, commits: 2, errors: 1 }),
    W('2026-08-03', 'report_gap', 'other', { ok: 4, gaps: 4 }),
    W('2026-08-03', 'update', 'other', { refused: 1 }),
    W('2026-07-27', 'list', 'grok_bot', { ok: 1 }),
    { ...W('2026-12-01', 'list', 'grok_bot', { ok: 99 }) }, // inside the raw window: raw rows show it
  ];

  it('members get one summed row per week; owners and admins one per week per client; weekly text; below raw rows', async () => {
    const tables = { ...baseTables(), connector_weekly_summaries: weekly() };
    const member = await mount('team_member', tables);
    const mw = [...member.section.querySelectorAll('[data-testid="activity-week"]')].map((w) => w.textContent);
    expect(mw).toHaveLength(2);
    expect(mw[0]).toBe(`Week of ${new Date(2026, 7, 3).toLocaleDateString()}: 7 looked, 3 previewed, 2 saved, 6 couldn't do`);
    expect(mw[1]).toContain('1 looked, 0 previewed, 0 saved, 0 couldn\'t do');
    const order = [...member.section.querySelectorAll('[data-testid="activity-row"],[data-testid="activity-week"]')].map((n) => n.dataset.testid);
    expect(order.lastIndexOf('activity-row')).toBeLessThan(order.indexOf('activity-week'));
    expect(member.section.textContent).not.toContain('99 looked');

    document.body.innerHTML = '';
    const owner = await mount('owner', tables);
    const ow = [...owner.section.querySelectorAll('[data-testid="activity-week"]')].map((w) => w.textContent);
    expect(ow).toHaveLength(3);
    expect(ow[0]).toContain('5 looked, 3 previewed, 2 saved, 1 couldn\'t do');
    expect(ow[0]).toContain('Grok Bot');
    expect(ow[1]).toContain('2 looked, 0 previewed, 0 saved, 5 couldn\'t do');
    expect(ow[1]).toContain('Other client');
  });

  it('buildWeeklyItems lists every week when there are no raw rows, and none under an assistant filter', async () => {
    expect(buildWeeklyItems(weekly(), { perClient: false, oldestRawAt: null })).toHaveLength(3);
    const feed = createActivityFeed({ db: fakeDb({ connector_calls: [], connector_gaps: [], connector_writes: [], connector_weekly_summaries: weekly() }), operationId: OP, connectionId: C1 });
    const pulled = await feed.pull(50);
    expect(pulled.items).toEqual([]);
    expect(pulled.weeklyOmitted).toBe(true);
  });

  it('shows a muted note when the assistant filter hides weekly rows that would have appeared, and not otherwise', async () => {
    const tables = { ...baseTables(), connector_weekly_summaries: weekly() };
    const owner = await mount('owner', tables);
    const note = () => owner.section.querySelector('[data-testid="activity-weekly-filter-note"]');
    expect(note()).toBeNull();
    expect(owner.section.querySelectorAll('[data-testid="activity-week"]').length).toBeGreaterThan(0);

    const filter = owner.section.querySelector('[data-testid="activity-filter"]');
    filter.value = C1;
    filter.dispatchEvent(new Event('change'));
    await flush();
    expect(note()).not.toBeNull();
    expect(note().textContent).toBe("Weekly summaries can't be filtered by assistant.");
    expect(owner.section.querySelectorAll('[data-testid="activity-week"]')).toHaveLength(0);
    expect(rows(owner.section).length).toBeGreaterThan(0);

    filter.value = '';
    filter.dispatchEvent(new Event('change'));
    await flush();
    expect(note()).toBeNull();

    document.body.innerHTML = '';
    const member = await mount('team_member', tables);
    expect(member.section.querySelector('[data-testid="activity-weekly-filter-note"]')).toBeNull();
    expect(member.section.querySelectorAll('[data-testid="activity-week"]').length).toBeGreaterThan(0);

    document.body.innerHTML = '';
    const inWindowOnly = { ...baseTables(), connector_weekly_summaries: [W('2026-12-01', 'list', 'grok_bot', { ok: 99 })] };
    const filteredInWindow = await mount('owner', inWindowOnly);
    const f = filteredInWindow.section.querySelector('[data-testid="activity-filter"]');
    f.value = C1;
    f.dispatchEvent(new Event('change'));
    await flush();
    expect(filteredInWindow.section.querySelector('[data-testid="activity-weekly-filter-note"]')).toBeNull();
  });
});

describe('T15 paging', () => {
  it('shows 50 rows, then Show more loads the next 50, and the button goes away at the end', async () => {
    const many = Array.from({ length: 120 }, (_, i) => call({ created_at: at(i + 1), tool: 'list_tables' }));
    const { section } = await mount('team_member', { connector_calls: many, connector_gaps: [], connector_writes: [], connector_weekly_summaries: [] });
    const btn = () => section.querySelector('[data-testid="activity-show-more"]');
    expect(rows(section)).toHaveLength(50);
    expect(btn().style.display).toBe('');
    btn().click(); await flush();
    expect(rows(section)).toHaveLength(100);
    btn().click(); await flush();
    expect(rows(section)).toHaveLength(120);
    expect(btn().style.display).toBe('none');
    expect(new Set(rows(section).map((r) => r.textContent)).size).toBeGreaterThan(1);
  });

  it('exactly 50 rows shows no Show more; rows sharing one timestamp are not lost or repeated across pages', async () => {
    const same = Array.from({ length: 60 }, () => call({ created_at: at(1) }));
    const { section } = await mount('team_member', { connector_calls: same, connector_gaps: [], connector_writes: [], connector_weekly_summaries: [] });
    expect(rows(section)).toHaveLength(50);
    section.querySelector('[data-testid="activity-show-more"]').click(); await flush();
    expect(rows(section)).toHaveLength(60);
    const fifty = await mount('team_member', { connector_calls: same.slice(0, 50), connector_gaps: [], connector_writes: [], connector_weekly_summaries: [] });
    expect(fifty.section.querySelector('[data-testid="activity-show-more"]').style.display).toBe('none');
  });

  it('a failed read shows an error, not a blank list', async () => {
    const db = { from: () => { const q = { select: () => q, eq: () => q, in: () => q, lte: () => q, or: () => q, order: () => q, limit: () => q, range: () => q, then: (res) => Promise.resolve({ data: null, error: { message: 'boom' } }).then(res) }; return q; } };
    const section = await renderAssistantActivityScreen(document.body, { operationId: OP, getRole: async () => 'team_member', db });
    document.body.appendChild(section);
    await flush();
    expect(section.textContent).toContain('Could not load assistant activity.');
  });

  it('the member path leaves connection_id out of the call and gap selects; the owner path keeps it', async () => {
    const tables = { connector_calls: [call()], connector_gaps: [], connector_writes: [], connector_weekly_summaries: [] };
    const memberDb = fakeDb(tables);
    await createActivityFeed({ db: memberDb, operationId: OP, perClient: false }).pull();
    const ownerDb = fakeDb(tables);
    await createActivityFeed({ db: ownerDb, operationId: OP, perClient: true }).pull();
    const rawSelects = (db) => db.log.filter((l) => l.table === 'connector_calls' || l.table === 'connector_gaps');
    const memberCols = rawSelects(memberDb);
    const ownerCols = rawSelects(ownerDb);
    expect(memberCols.length).toBeGreaterThan(0);
    expect(ownerCols.length).toBeGreaterThan(0);
    for (const l of memberCols) {
      expect(String(l.columns).split(',')).not.toContain('connection_id');
    }
    for (const l of ownerCols) {
      expect(String(l.columns).split(',')).toContain('connection_id');
    }
  });
});

describe('gates', () => {
  it('level and member wait for schema 64; only owner and admin may see the assistant', () => {
    expect(isConnectorWritesReleased(62)).toBe(false);
    expect(isConnectorWritesReleased(64)).toBe(true);
    expect(canSeeAssistant('owner')).toBe(true);
    expect(canSeeAssistant('admin')).toBe(true);
    expect(canSeeAssistant('team_member')).toBe(false);
    expect(canSeeAssistant(null)).toBe(false);
  });
});

describe('OI-0307 Settings entry card and Assistant activity screen', () => {
  const LIST_IDS = ['activity-list', 'activity-row', 'activity-filter', 'activity-show-more'];

  it('L1 Settings shows the entry card only: title, intro, Open button, and no list, row, filter or Show more', async () => {
    const card = renderAssistantActivitySection(OP, async () => 'owner');
    document.body.appendChild(card);
    await flush();
    expect(card.dataset.testid).toBe('settings-assistant-activity');
    expect(card.querySelector('h3').textContent).toBe('Assistant activity');
    expect(card.textContent).toContain(enLocale.assistantActivity.intro);
    const btn = card.querySelector('[data-testid="settings-assistant-activity-link"]');
    expect(btn.textContent).toBe('Open Assistant activity');
    expect(btn.className).toBe('btn btn-outline');
    for (const id of LIST_IDS) expect(card.querySelector(`[data-testid="${id}"]`)).toBeNull();
  });

  it('L2 Open Assistant activity goes to #/settings/assistant-activity, and the screen shows the list with the owner filter', async () => {
    window.location.hash = '#/settings';
    const card = renderAssistantActivitySection(OP, async () => 'team_member');
    document.body.appendChild(card);
    await flush();
    card.querySelector('[data-testid="settings-assistant-activity-link"]').click();
    expect(window.location.hash).toBe('#/settings/assistant-activity');
    expect(ASSISTANT_ACTIVITY_ROUTE).toBe('#/settings/assistant-activity');
    const { readFileSync } = await import('node:fs');
    const main = readFileSync('src/main.js', 'utf8');
    expect(main).toMatch(/route\(ASSISTANT_ACTIVITY_ROUTE, \(c\) => renderAssistantActivityScreen\(c\)\)/);

    const { section } = await mount('owner', baseTables());
    const screen = document.querySelector('[data-testid="assistant-activity-screen"]');
    expect(screen.firstElementChild.dataset.testid).toBe('assistant-activity-back');
    expect(section.querySelector('h3').textContent).toBe('Assistant activity');
    expect(rows(section).length).toBeGreaterThan(0);
    expect(section.querySelector('[data-testid="activity-filter"]')).not.toBeNull();
    expect(section.querySelector('[data-testid="activity-assistant"]')).not.toBeNull();
  });

  it('L3 ← Settings returns to #/settings', async () => {
    window.location.hash = '#/settings/assistant-activity';
    const container = document.createElement('div');
    document.body.appendChild(container);
    await renderAssistantActivityScreen(container, { operationId: OP, getRole: async () => 'team_member', db: fakeDb(baseTables()) });
    const back = container.querySelector('[data-testid="assistant-activity-back"]');
    expect(back.textContent).toBe('← Settings');
    back.click();
    expect(window.location.hash).toBe('#/settings');
  });

  it('L4 non-members (unknown role, bot) see neither the entry card nor the screen list', async () => {
    for (const role of [null, 'bot', undefined]) {
      document.body.innerHTML = '';
      const card = renderAssistantActivitySection(OP, async () => role);
      document.body.appendChild(card);
      const container = document.createElement('div');
      document.body.appendChild(container);
      const section = await renderAssistantActivityScreen(container, { operationId: OP, getRole: async () => role, db: fakeDb(baseTables()) });
      await flush();
      expect(card.isConnected).toBe(false);
      expect(section.isConnected).toBe(false);
      expect(document.body.textContent).not.toContain('Assistant looked');
    }
  });

  it('L5 the Settings entry card makes no connector activity read and shows no count', async () => {
    const db = fakeDb(baseTables());
    const api = { list: vi.fn(async () => ({ connections: connections() })) };
    for (const role of ['owner', 'admin', 'team_member']) {
      const card = renderAssistantActivitySection(OP, async () => role, { db, api });
      document.body.appendChild(card);
      await flush();
      expect(card.isConnected).toBe(true);
    }
    expect(db.log).toEqual([]);
    expect(api.list).not.toHaveBeenCalled();
  });
});
