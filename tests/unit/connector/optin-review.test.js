/** @file #437 PR C2 (#561) T14 — the opt-in switch and the hidden reviewer route.
 * The 060 SQL itself (policies, log trigger, connector_review_calls and connector_shape) is proven by
 * tests/sql/run-bot-connector-060.mjs; here a small PostgREST double stands in for it so the
 * browser parts are tested: who gets the switch, what it writes, the window defaults, "Not
 * available" on 42501, the banner, and that the page shows nothing the RPC did not return. */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setLocale } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import * as store from '../../../src/data/store.js';
import { renderCaptureOptInSwitch } from '../../../src/features/connector/optin-switch.js';
import { readOptIn, writeOptIn, canChangeOptIn, OptInError } from '../../../src/features/connector/client/optin.js';
import {
  resolveReviewWindow, parseReviewParams, classifyRow, classifyRows, fetchReviewCalls, isReviewFarmId,
  localMidnightIso, DEFAULT_REVIEW_LIMIT, MAX_REVIEW_LIMIT,
} from '../../../src/features/connector/client/review.js';
import { renderAssistantReviewPage } from '../../../src/features/connector/review-page.js';

const OP = '00000000-0000-4000-8000-00000000d001';
const OTHER = '00000000-0000-4000-8000-00000000d002';
const ADMIN = '00000000-0000-4000-8000-00000000d101';
const MEMBER = '00000000-0000-4000-8000-00000000d102';
const REVIEWER = '00000000-0000-4000-8000-00000000d103';
const ROOT = process.cwd();
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeAll(() => setLocale('en', enLocale));
beforeEach(() => { store._reset(); document.body.innerHTML = ''; });

/** connector_shape, ported: leaves become placeholders, arrays keep the first element plus __count. */
function shape(v) {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) {
    if (v.length === 0) return { __count: 0 };
    const first = shape(v[0]);
    return first && typeof first === 'object' && !Array.isArray(first) ? { ...first, __count: v.length } : { __item: first, __count: v.length };
  }
  if (typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)]));
  if (typeof v === 'string') return '<text>';
  if (typeof v === 'number') return '<number>';
  return '<bool>';
}

const CALLS = [
  { id: 'c1', operation_id: OP, tool: 'update', client: 'grok_bot', status: 'ok', latency_ms: 41, row_count: 1, error_code: null, error_message: null,
    intent: 'Move the Hereford herd to North Ridge', intent_redacted: 'Move the <text> herd to <text>',
    args: { table: 'animals', values: { name: 'Bessie', weight: 612, bred: true } }, result_summary: { saved: [{ id: 'abc', note: 'secret-note' }] },
    created_at: '2026-12-04T15:00:00Z' },
  { id: 'c2', operation_id: OP, tool: 'list', client: 'grok_bot', status: 'error', latency_ms: 9, row_count: null, error_code: 'not_found', error_message: 'No such pasture Home Place',
    intent: 'Look at Home Place', intent_redacted: 'Look at <text>', args: { table: 'locations' }, result_summary: null, created_at: '2026-12-03T15:00:00Z' },
];

/** The RPC and table behaviour of 060 that the browser relies on. */
function createDb({ user, memberOf = [], reviewers = [], optins = [], calls = CALLS, adminOf = [] } = {}) {
  const log = [];
  const state = { optins: optins.map((o) => ({ ...o })), optinLog: [], rpcCalls: [] };
  const err = (code) => ({ data: null, error: { code, message: code } });
  return {
    state,
    auth: { getUser: async () => ({ data: { user: user ? { id: user } : null } }) },
    from(table) {
      log.push(table);
      if (table !== 'connector_capture_optins') return { select: () => ({ eq: async () => err('42501') }) };
      return {
        select: () => ({
          eq: (_c, op) => ({
            maybeSingle: async () => (memberOf.includes(op) || adminOf.includes(op)
              ? { data: state.optins.find((o) => o.operation_id === op) ?? null, error: null }
              : { data: null, error: null }),
          }),
        }),
        upsert: (row) => ({
          select: () => ({
            single: async () => {
              if (!adminOf.includes(row.operation_id) || row.decided_by !== user) return err('42501');
              const i = state.optins.findIndex((o) => o.operation_id === row.operation_id);
              if (i >= 0) state.optins[i] = { ...state.optins[i], ...row }; else state.optins.push({ ...row });
              state.optinLog.push({ operation_id: row.operation_id, opted_in: row.opted_in, decided_by: row.decided_by });
              return { data: { opted_in: row.opted_in, decided_at: row.decided_at, decided_by: row.decided_by }, error: null };
            },
          }),
        }),
      };
    },
    async rpc(name, args) {
      state.rpcCalls.push({ name, args });
      const member = memberOf.includes(args.p_operation_id);
      if (!user || !(member || reviewers.includes(user))) return err('42501');
      const full = member || state.optins.some((o) => o.operation_id === args.p_operation_id && o.opted_in);
      const rows = calls.filter((c) => c.operation_id === args.p_operation_id
        && (!args.p_from || c.created_at >= args.p_from) && (!args.p_to || c.created_at < args.p_to))
        .slice(0, Math.min(args.p_limit, 500))
        .map((c) => (full ? c : { ...c, intent: c.intent_redacted, args: shape(c.args), result_summary: shape(c.result_summary), error_message: shape(c.error_message) }));
      return { data: rows, error: null };
    },
  };
}

describe('T14 the opt-in switch', () => {
  it('only owner and admin get a switch; a team member and a bot get none', () => {
    expect(canChangeOptIn('owner')).toBe(true);
    expect(canChangeOptIn('admin')).toBe(true);
    for (const role of ['team_member', 'bot', null, undefined]) expect(renderCaptureOptInSwitch(role, OP, { client: createDb() })).toBeNull();
  });

  it('is off by default (no row), loads, then writes the upsert as the signed-in admin and withdraws', async () => {
    const db = createDb({ user: ADMIN, adminOf: [OP], memberOf: [OP] });
    const field = renderCaptureOptInSwitch('admin', OP, { client: db, now: () => new Date('2026-12-05T12:00:00Z') });
    document.body.appendChild(field);
    expect(field.textContent).toContain("Share this farm's assistant activity, including the values, with the GTHO team.");
    const box = field.querySelector('input');
    expect(box.disabled).toBe(true);
    await flush();
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(false);
    expect(field.textContent).toContain('Never changed. Sharing is off.');

    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await flush();
    expect(db.state.optins).toEqual([expect.objectContaining({ operation_id: OP, opted_in: true, decided_by: ADMIN })]);
    expect(db.state.optinLog).toHaveLength(1);
    expect(field.textContent).toMatch(/Sharing turned on by you on /);

    box.checked = false;
    box.dispatchEvent(new Event('change'));
    await flush();
    expect(db.state.optins[0].opted_in).toBe(false);
    expect(db.state.optinLog.map((l) => l.opted_in)).toEqual([true, false]);
    expect(field.textContent).toMatch(/Sharing turned off by you on /);
  });

  it('names another admin who last changed it; a refused save puts the box back and says nothing changed', async () => {
    store.add('operationMembers', { id: 'm1', userId: MEMBER, displayName: 'Pat Admin' }, () => ({ valid: true, errors: [] }), (r) => r, 'operation_members');
    const db = createDb({ user: ADMIN, adminOf: [OP], memberOf: [OP], optins: [{ operation_id: OP, opted_in: true, decided_by: MEMBER, decided_at: '2026-12-01T10:00:00Z' }] });
    const field = renderCaptureOptInSwitch('owner', OP, { client: db });
    await flush();
    expect(field.querySelector('input').checked).toBe(true);
    expect(field.textContent).toContain('Sharing turned on by Pat Admin on ');
    const refusing = createDb({ user: ADMIN, adminOf: [], memberOf: [OP] });
    const field2 = renderCaptureOptInSwitch('owner', OP, { client: refusing });
    await flush();
    const box = field2.querySelector('input');
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await flush();
    expect(box.checked).toBe(false);
    expect(field2.textContent).toContain('Could not save. Nothing changed.');
  });

  it('a team member cannot write through the client path, and the policy refuses decided_by that is not the caller', async () => {
    const db = createDb({ user: MEMBER, memberOf: [OP] });
    await expect(writeOptIn(OP, true, 'team_member', { client: db })).rejects.toBeInstanceOf(OptInError);
    expect(db.state.optins).toEqual([]);
    const nonAdmin = createDb({ user: MEMBER, memberOf: [OP] });
    await expect(writeOptIn(OP, true, 'admin', { client: nonAdmin })).rejects.toMatchObject({ code: '42501' });
    expect(nonAdmin.state.optins).toEqual([]);
    expect(await readOptIn(OP, { client: nonAdmin })).toMatchObject({ optedIn: false, decidedAt: null });
  });
});

describe('T14 the reviewer window and parameters', () => {
  const TZ = 'America/New_York';
  it('defaults: from = today minus 30 days, to = today (whole day, local midnights), limit 200', () => {
    const w = resolveReviewWindow({}, '2026-12-05', { timeZone: TZ });
    expect(w).toMatchObject({ from: '2026-11-05', to: '2026-12-05', limit: DEFAULT_REVIEW_LIMIT, timeZone: TZ });
    expect(w.pFrom).toBe(localMidnightIso('2026-11-05', TZ));
    expect(w.pTo).toBe(localMidnightIso('2026-12-05', TZ, 1));
    expect(w.pFrom).toBe('2026-11-05T05:00:00.000Z'); // EST, UTC-5
    expect(w.pTo).toBe('2026-12-06T05:00:00.000Z');   // next local midnight after 5 Dec (6 Dec 00:00 EST), as a UTC instant; 6 Dec is still Eastern Standard Time
    // Design verified: a 9:30 PM ET call on `to` must stay inside the window (UTC midnight would drop it).
    const lateEveningEt = Date.parse('2026-12-05T21:30:00-05:00');
    expect(lateEveningEt).toBeGreaterThanOrEqual(Date.parse(w.pFrom));
    expect(lateEveningEt).toBeLessThan(Date.parse(w.pTo));
    expect(DEFAULT_REVIEW_LIMIT).toBe(200);
  });
  it('URL overrides win, the limit is capped at 500, and junk falls back to the defaults', () => {
    const w = resolveReviewWindow({ from: '2026-12-01', to: '2026-12-03', limit: '50' }, '2026-12-05', { timeZone: TZ });
    expect(w).toMatchObject({ from: '2026-12-01', to: '2026-12-03', limit: 50 });
    expect(w.pFrom).toBe(localMidnightIso('2026-12-01', TZ));
    expect(w.pTo).toBe(localMidnightIso('2026-12-03', TZ, 1));
    expect(resolveReviewWindow({ limit: '9999' }, '2026-12-05', { timeZone: TZ }).limit).toBe(MAX_REVIEW_LIMIT);
    expect(resolveReviewWindow({ limit: 'abc', from: 'nope', to: '2026-02-31' }, '2026-12-05', { timeZone: TZ })).toMatchObject({ from: '2026-11-05', to: '2026-12-05', limit: 200 });
    expect(resolveReviewWindow({ from: '2026-12-09' }, '2026-12-05', { timeZone: TZ }).from).toBe('2026-12-05');
    expect(parseReviewParams(`#/assistant-activity/review?farm=${OP}&limit=7`)).toMatchObject({ farm: OP, limit: '7' });
    expect(isReviewFarmId(OP)).toBe(true);
    expect(isReviewFarmId('x')).toBe(false);
  });
  it('the RPC gets the signature of 060: p_operation_id, p_from, p_to, p_limit (local midnights)', async () => {
    const db = createDb({ user: ADMIN, memberOf: [OP] });
    const w = resolveReviewWindow({}, '2026-12-05', { timeZone: TZ });
    await fetchReviewCalls(OP, w, { client: db });
    expect(db.state.rpcCalls[0]).toEqual({ name: 'connector_review_calls', args: {
      p_operation_id: OP, p_from: '2026-11-05T05:00:00.000Z', p_to: '2026-12-06T05:00:00.000Z', p_limit: 200 } });
    const sql = readFileSync(join(ROOT, 'supabase/migrations', readdirSync(join(ROOT, 'supabase/migrations')).find((f) => f.startsWith('060'))), 'utf8');
    expect(sql).toContain('p_operation_id uuid, p_from timestamptz, p_to timestamptz, p_limit integer DEFAULT 500');
  });
});

describe('T14 the reviewer route', () => {
  const page = async (db, hash, extra = {}) => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    await renderAssistantReviewPage(container, { client: db, hash, today: '2026-12-05', timeZone: 'America/New_York', ...extra });
    return container;
  };
  const review = (farm) => `#/assistant-activity/review?farm=${farm}&from=2026-12-01`;

  it('says only "Not available" for a non-member, non-reviewer, or a bot (42501), and shows no call', async () => {
    for (const db of [createDb({ user: MEMBER }), createDb({ user: null }), createDb({ user: REVIEWER, reviewers: [] })]) {
      const c = await page(db, review(OP));
      expect(c.querySelector('[data-testid="review-unavailable"]').textContent).toBe('Not available');
      expect(c.querySelector('[data-testid="review-call"]')).toBeNull();
      expect(c.querySelector('[data-testid="review-banner"]')).toBeNull();
    }
  });

  it('a reviewer sees the redacted shape with no opt-in, full after opt-in, redacted again after withdraw', async () => {
    const db = createDb({ user: REVIEWER, reviewers: [REVIEWER], adminOf: [] });
    const seen = [];
    for (const optedIn of [false, true, false]) {
      db.state.optins = [{ operation_id: OP, opted_in: optedIn, decided_by: ADMIN, decided_at: '2026-12-05T10:00:00Z' }];
      const c = await page(db, review(OP));
      seen.push({ mode: c.querySelector('[data-testid="review-banner"]').dataset.mode, text: c.textContent });
    }
    expect(seen.map((s) => s.mode)).toEqual(['redacted', 'full', 'redacted']);
    expect(seen[0].text).toContain('Redacted');
    expect(seen[1].text).toContain('Full (this farm opted in).');
    expect(seen[1].text).toContain('Bessie');
    for (const hidden of ['Bessie', 'secret-note', 'Home Place', 'Hereford', 'North Ridge', '612']) expect(seen[0].text).not.toContain(hidden);
    expect(seen[2].text).not.toContain('Bessie');
  });

  it('redacted output never contains a value from args or result_summary', async () => {
    const db = createDb({ user: REVIEWER, reviewers: [REVIEWER] });
    const c = await page(db, review(OP));
    const out = c.textContent + [...c.querySelectorAll('pre')].map((p) => p.textContent).join(' ');
    const values = [];
    const walk = (v) => { if (v && typeof v === 'object') Object.values(v).forEach(walk); else if (v !== null && v !== undefined) values.push(String(v)); };
    for (const call of CALLS) { walk(call.args); walk(call.result_summary); values.push(call.error_message ?? ''); }
    for (const v of values.filter((x) => x.length > 2)) expect(out).not.toContain(v);
    expect(c.querySelectorAll('[data-testid="review-call"]')).toHaveLength(2);
    expect(c.textContent).toContain('not_found');
    expect(c.textContent).toContain('<text>'); // 060 connector_shape of error_message
    expect(c.textContent).not.toContain('No such pasture Home Place');
  });

  it("a member's own farm is shown in full with its own label", async () => {
    store.add('operations', { id: OP, name: 'Mine' }, () => ({ valid: true, errors: [] }), (r) => r, 'operations');
    const c = await page(createDb({ user: ADMIN, memberOf: [OP] }), review(OP));
    expect(c.querySelector('[data-testid="review-banner"]').textContent).toBe('Full (you are a member of this farm).');
    expect(c.textContent).toContain('No such pasture Home Place');
  });

  it('empty window: no banner and an empty note; the window line shows the defaults', async () => {
    const c = await page(createDb({ user: REVIEWER, reviewers: [REVIEWER] }), `#/assistant-activity/review?farm=${OTHER}`);
    expect(c.querySelector('[data-testid="review-empty"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="review-banner"]')).toBeNull();
    expect(c.querySelector('[data-testid="review-window"]').textContent).toContain('2026-11-05 to 2026-12-05, up to 200');
  });

  it('a missing or malformed farm id says "Not available" and makes no call', async () => {
    const db = createDb({ user: REVIEWER, reviewers: [REVIEWER] });
    const c = await page(db, '#/assistant-activity/review?farm=nope');
    expect(c.querySelector('[data-testid="review-unavailable"]')).not.toBeNull();
    expect(db.state.rpcCalls).toEqual([]);
  });
});

describe('banner inference from the rows', () => {
  it('real values mean full, placeholders mean redacted, nothing to tell them apart means no banner', () => {
    expect(classifyRow(CALLS[0])).toBe('full');
    expect(classifyRow({ ...CALLS[0], intent: CALLS[0].intent_redacted, args: shape(CALLS[0].args), result_summary: shape(CALLS[0].result_summary), error_message: null })).toBe('redacted');
    expect(classifyRow({ intent: 'x', intent_redacted: 'x', args: {}, result_summary: null, error_message: null })).toBe('unknown');
    expect(classifyRow({ intent: 'a b', intent_redacted: 'a <text>', args: {} })).toBe('full');
    expect(classifyRows([])).toBeNull();
    expect(classifyRows([{ intent: 'x', intent_redacted: 'x', args: {} }])).toBeNull();
  });
});

describe('a bot cannot reach the switch', () => {
  it('no connector_* table is in the connector catalog and the opt-in module is not imported by server code', async () => {
    const { TABLE_COLUMNS } = await import('../../../src/features/connector/table-catalog.js');
    expect(Object.keys(TABLE_COLUMNS).filter((t) => t.startsWith('connector_') || t === 'onboarding_sessions')).toEqual([]);
    const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
    const hits = walk(join(ROOT, 'src/features/connector/server'))
      .filter((f) => /client\/optin|optin-switch|connector_capture_optins|connector_review_calls/.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
