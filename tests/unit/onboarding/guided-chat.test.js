/**
 * @file #437 PR D D1b-2 slice 4 — the guided chat in the browser: the turn stream client, the
 * full-screen chat with "Leave for now", Approve cards, Keep current / Skip, the checklist, plain
 * words for every code, and Settings → Guided setup (brief §3.1, §3.3, §3.4, §15 rulings 3, 5, 7,
 * §16 ruling 5). Synthetic ids only.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import en from '../../../src/i18n/locales/en.json';
import { setLocale, t } from '../../../src/i18n/i18n.js';
import { createFrameReader, parseFrame, TURN_EVENTS } from '../../../src/features/onboarding/client/sse.js';
import { createOnboardingApi, OnboardingApiError, readSessionTurns } from '../../../src/features/onboarding/client/api.js';
import { PAUSED_KEYS, ERROR_KEYS, GENERIC_ERROR_KEY, pausedKey, errorKey } from '../../../src/features/onboarding/client/messages.js';
import { openGuidedChat, MAX_MESSAGE_CHARS } from '../../../src/features/onboarding/client/chat.js';
import { renderPreviewCard, columnLabel } from '../../../src/features/onboarding/client/preview-card.js';
import { renderGuidedSetupSection } from '../../../src/features/onboarding/client/guided-settings.js';
import { bootstrapAcked } from '../../../src/features/onboarding/client/handoff-ready.js';

beforeAll(() => setLocale('en', en));

const OP = '00000000-0000-4000-8000-00000000a001';
const SESSION = { id: '00000000-0000-4000-8000-00000000d001', status: 'active', started_at: '2026-12-07T07:00:00Z', expires_at: '2026-12-14T07:00:00Z', ended_at: null, max_expires_at: '2027-01-06T07:00:00Z' };
const PREVIEW_ID = 'gtp_SettingsPreview0123';
const q = (root, id) => root.querySelector(`[data-testid="${id}"]`);
const qa = (root, id) => [...root.querySelectorAll(`[data-testid="${id}"]`)];
const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
const SECTIONS = [
  { section: 'grazing', state: 'untouched', columns: [] },
  { section: 'season', state: 'skipped', columns: [] },
  { section: 'feeding', state: 'answered', columns: [] },
];
const SETTINGS_PREVIEW = {
  tool: 'set_farm_settings', preview_id: PREVIEW_ID, label: 'farm_settings:grazing', table: 'farm_settings', source_document: 'settings walkthrough',
  row_count: 1, counts: null, page: 1, total_pages: 1, rows: [], errors: [], warnings: [],
  settings: { section: 'grazing', unit_system: 'imperial', columns: [
    { column: 'default_au_weight_kg', unit: 'lbs', before: 1001, after: 1100, changed: true },
    { column: 'recovery_required', unit: null, before: true, after: true, changed: false },
  ] },
};

function fakeApi({ allowResume = false, ...over } = {}) {
  const calls = [];
  const api = {
    calls,
    sessions: vi.fn(async () => ({ sessions: [SESSION], enabled: true, assistant_ready: true, can_start: false })),
    history: vi.fn(async () => []),
    start: vi.fn(async () => ({ session: SESSION })),
    extend: vi.fn(async () => ({ session: SESSION })),
    end: vi.fn(async () => ({ ended: true })),
    previewPage: vi.fn(async () => ({ page: 2, rows: [] })),
    approve: vi.fn(async () => ({ result: { status: 'committed', table: 'farm_settings', label: 'farm_settings:grazing' }, settings_section: { section: 'grazing', state: 'answered', saved: true }, settings_sections: [{ ...SECTIONS[0], state: 'answered' }] })),
    settingsSection: vi.fn(async (_op, section, state) => ({ section, state, settings_sections: SECTIONS.map((s) => (s.section === section ? { ...s, state } : s)) })),
    turn: vi.fn(async (_op, _text, onEvent) => {
      onEvent({ event: 'sections', data: { sections: SECTIONS } });
      onEvent({ event: 'delta', data: { text: 'Here is your ' } });
      onEvent({ event: 'tool', data: { name: 'set_farm_settings', status: 'running' } });
      onEvent({ event: 'delta', data: { text: 'grazing card.' } });
      onEvent({ event: 'preview', data: SETTINGS_PREVIEW });
      onEvent({ event: 'done', data: { turn_index: 3, paused: 'tool_rounds_exhausted' } });
    }),
    ...over,
  };
  // OI-0323 Q-P1: a chat opened on earlier turns asks the server for a resume turn. Unless a test
  // opts in (allowResume), the fake server answers "not needed", so the older tests (which open a
  // chat on history to get past the kickoff) see the chat they always saw.
  const inner = api.turn;
  api.turn = vi.fn(async (op, text, onEvent, opts) => {
    if (opts?.resume && !allowResume) throw Object.assign(new Error('x'), { status: 409, code: 'resume-not-needed' });
    return inner(op, text, onEvent, opts);
  });
  return api;
}

describe('the turn stream (§15 ruling 3)', () => {
  it('parses frames split across chunks; drops unknown events and bad JSON', () => {
    const r = createFrameReader();
    expect(r.push('event: delta\ndata: {"text":"He')).toEqual([]);
    expect(r.push('llo"}\n\nevent: secret\ndata: {"token":"x"}\n\nevent: done\ndata: nope\n\n')).toEqual([{ event: 'delta', data: { text: 'Hello' } }]);
    expect(r.push('event: done\r\ndata: {"turn_index":1,"paused":null}')).toEqual([]);
    expect(r.end()).toEqual([{ event: 'done', data: { turn_index: 1, paused: null } }]);
    expect(TURN_EVENTS).toEqual(['delta', 'tool', 'preview', 'done', 'error', 'sections', 'mapping']);
    expect(parseFrame('data: {}')).toBeNull();
  });

  it('api.turn posts only the farmer text with the owner\'s own bearer and streams events in order', async () => {
    const body = 'event: delta\ndata: {"text":"Hi"}\n\nevent: done\ndata: {"turn_index":1,"paused":null}\n\n';
    const fetch = vi.fn(async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    const api = createOnboardingApi({ supabaseUrl: 'https://x.test/', anonKey: 'anon', getAccessToken: async () => 'owner-jwt', fetch });
    const events = [];
    await api.turn(OP, 'We run 40 cows', (e) => events.push(e));
    expect(events.map((e) => e.event)).toEqual(['delta', 'done']);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://x.test/functions/v1/gtho-onboarding');
    expect(JSON.parse(init.body)).toEqual({ action: 'turn', operation_id: OP, text: 'We run 40 cows' });
    expect(init.headers.authorization).toBe('Bearer owner-jwt');
  });

  it('a refusal before the stream throws its code (429, 503, 409)', async () => {
    for (const [status, code] of [[429, 'onboarding-limit-rate'], [503, 'guided-setup-monthly-stop'], [409, 'turn-in-progress']]) {
      const fetch = async () => new Response(JSON.stringify({ error: code }), { status, headers: { 'content-type': 'application/json' } });
      const api = createOnboardingApi({ supabaseUrl: 'https://x.test', anonKey: 'anon', getAccessToken: async () => 'owner-jwt', fetch });
      await expect(api.turn(OP, 'x', () => {})).rejects.toMatchObject({ status, code });
    }
    expect(new OnboardingApiError(429, 'x')).toBeInstanceOf(Error);
  });

  it('approve, settings_section and the session actions post exactly their fields', async () => {
    const fetch = vi.fn(async () => new Response('{}', { status: 200 }));
    const api = createOnboardingApi({ supabaseUrl: 'https://x.test', anonKey: 'anon', getAccessToken: async () => 'owner-jwt', fetch });
    await api.approve(OP, PREVIEW_ID, 'key-0001-abcdef');
    await api.settingsSection(OP, 'season', 'skipped');
    await api.start(OP); await api.extend(OP); await api.end(OP); await api.sessions(OP);
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
      { action: 'approve', operation_id: OP, preview_id: PREVIEW_ID, idempotency_key: 'key-0001-abcdef' },
      { action: 'settings_section', operation_id: OP, section: 'season', state: 'skipped' },
      { action: 'start', operation_id: OP }, { action: 'extend', operation_id: OP }, { action: 'end', operation_id: OP }, { action: 'sessions', operation_id: OP },
    ]);
  });

  it('the transcript read-back shows only farmer and assistant turns, oldest first, as the owner', async () => {
    const seen = [];
    const chain = (rows) => {
      const c = { select: () => c, eq: (k, v) => { seen.push([k, v]); return c; }, in: (k, v) => { seen.push([k, v]); return c; }, order: () => c, limit: async () => ({ data: rows, error: null }) };
      return c;
    };
    const client = { from: (table) => (table === 'assistant_conversations' ? chain([{ id: 'conv-1' }]) : chain([{ turn_index: 2, speaker: 'assistant', text: 'B' }, { turn_index: 1, speaker: 'user', text: 'A' }])) };
    expect(await readSessionTurns(client, OP, SESSION.id)).toEqual([{ speaker: 'user', text: 'A' }, { speaker: 'assistant', text: 'B' }]);
    expect(seen).toContainEqual(['session_id', SESSION.id]);
    expect(seen).toContainEqual(['speaker', ['user', 'assistant']]);
  });
});

describe('plain words (§15 ruling 7, §16 ruling 5)', () => {
  it('every paused reason and refusal code maps to an English line with no code, "AI", "model" or "token"', () => {
    expect(Object.keys(PAUSED_KEYS)).toEqual(['tool_rounds_exhausted', 'output_budget_exhausted', 'context_budget_exhausted']);
    for (const key of [...Object.values(PAUSED_KEYS), ...Object.values(ERROR_KEYS), GENERIC_ERROR_KEY, pausedKey('other')]) {
      const text = t(key);
      expect(text, key).not.toBe(key);
      expect(text).not.toMatch(/_|\bAI\b|model|token/i);
    }
    expect(t(errorKey('onboarding-limit-rate'))).toBe('Setup has hit its limit for now. Try again in a few minutes.');
    expect(t(errorKey('onboarding-limit-session'))).toBe('This setup session has used its allowance. Ask GTHO support to extend it.');
    expect(t(errorKey('guided-setup-monthly-stop'))).toBe('Guided setup is paused for now; you can still set up the farm yourself.');
    expect(t(errorKey('anything-else'))).toBe(t(GENERIC_ERROR_KEY));
    expect(t('onboarding.guided.offline')).toBe('Connect to the internet to start your guided setup.');
  });

  it('no onboarding.guided English text says AI, model or token', () => {
    const walk = (o) => Object.values(o).flatMap((v) => (typeof v === 'string' ? [v] : walk(v)));
    // §17.4 / §18.7 (Tim cards t2092s8362, t2097s8383, t2129s8526 Q-G1 A): the approved farmer
    // notices say "AI assistant" on purpose. Every other guided text still avoids AI, model, token.
    // D3a ruling 7: the upload notice (chat card and Settings) is the brief's text verbatim and says AI.
    const { aiNoticeShort, aiNoticeLongTitle, aiNoticeLong1, aiNoticeLong2, aiNoticeLong3, aiNoticeUploads, upload, ...rest } = en.onboarding.guided;
    const { noticeText, ...uploadRest } = upload;
    expect([aiNoticeShort, aiNoticeLongTitle, aiNoticeLong1, aiNoticeLong2, aiNoticeLong3, aiNoticeUploads, noticeText].every((x) => typeof x === 'string')).toBe(true);
    for (const text of walk({ rest, uploadRest })) expect(text).not.toMatch(/\bAI\b|\bmodel\b|token/i);
  });

  it('the client files build the DOM with el() only, never innerHTML', () => {
    for (const f of readdirSync('src/features/onboarding/client')) {
      const code = readFileSync(`src/features/onboarding/client/${f}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(code, f).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
    }
  });
});

describe('the full-screen chat (§15 ruling 7)', () => {
  it('hand-off offline shows the offline message in place of the chat, then opens Start on its own once acked', async () => {
    let online = false;
    const timers = [];
    const api = fakeApi({ sessions: vi.fn(async () => ({ sessions: [], enabled: true, assistant_ready: true, can_start: true })) });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => online, isReady: () => online, setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {} });
    expect(q(root, 'guided-chat')).not.toBeNull();
    expect(q(root, 'guided-offline').textContent).toBe('Connect to the internet to start your guided setup.');
    expect(api.sessions).not.toHaveBeenCalled();
    online = true;
    timers[0]();
    await flush();
    expect(q(root, 'guided-offline')).toBeNull();
    expect(q(root, 'guided-start')).not.toBeNull();
    q(root, 'guided-start').click();
    await flush();
    expect(api.start).toHaveBeenCalledWith(OP);
    expect(q(root, 'guided-input').getAttribute('maxlength')).toBe(String(MAX_MESSAGE_CHARS));
  });

  it('a turn streams text, shows the settings card with before/after, the checklist and the paused line', async () => {
    const api = fakeApi({ history: vi.fn(async () => [{ speaker: 'user', text: 'hi' }, { speaker: 'assistant', text: 'hello' }]) });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    expect(api.history).toHaveBeenCalledWith(OP, SESSION.id);
    expect(qa(root, 'guided-bubble-assistant').map((b) => b.textContent)).toEqual(['hello']);
    q(root, 'guided-input').value = 'Set the grazing defaults';
    q(root, 'guided-send').click();
    await flush();
    expect(api.turn.mock.calls.filter((c) => !c[3]?.resume)[0].slice(0, 2)).toEqual([OP, 'Set the grazing defaults']);
    expect(qa(root, 'guided-bubble-assistant').map((b) => b.textContent)).toEqual(['hello', 'Here is your grazing card.']);
    const card = q(root, 'guided-preview');
    expect(card.dataset.section).toBe('grazing');
    const cols = qa(card, 'guided-preview-column');
    expect(cols[0].dataset.changed).toBe('true');
    expect(q(cols[0], 'guided-preview-before').textContent).toBe('1001 lbs');
    expect(q(cols[0], 'guided-preview-after').textContent).toBe('1100 lbs');
    expect(cols[1].dataset.changed).toBe('false');
    expect(q(cols[1], 'guided-preview-value').textContent).toBe('Yes');
    expect(q(cols[1], 'guided-preview-after')).toBeNull();
    expect(card.textContent).not.toContain(PREVIEW_ID);
    expect(qa(root, 'guided-section').map((r) => [r.dataset.section, r.dataset.state])).toEqual([['grazing', 'untouched'], ['season', 'skipped'], ['feeding', 'answered']]);
    expect(qa(root, 'guided-note').map((n) => n.textContent)).toContain('I paused here; tell me to carry on.');
    expect(root.textContent).not.toMatch(/tool_rounds_exhausted|set_farm_settings/);
  });

  it('Approve posts the preview id with one key per card; the checklist follows the reply', async () => {
    const api = fakeApi();
    const keys = [];
    const card = renderPreviewCard(SETTINGS_PREVIEW, { operationId: OP, api, newKey: () => { keys.push(`key-${keys.length}-abcdef`); return keys.at(-1); }, onSaved: (r) => keys.push(r.settings_sections.length) });
    q(card, 'guided-approve').click();
    await flush();
    expect(api.approve).toHaveBeenCalledWith(OP, PREVIEW_ID, 'key-0-abcdef');
    expect(q(card, 'guided-preview-status').textContent).toBe('Your settings were saved.');
    expect(q(card, 'guided-approve')).toBeNull();
    expect(keys).toEqual(['key-0-abcdef', 1]);
  });

  it('Design slice 3 answer 5 / F2: state_recorded:false still reads as saved; a failed Approve can be retried with the same key', async () => {
    const api = fakeApi({ approve: vi.fn().mockRejectedValueOnce(Object.assign(new Error('x'), { status: 502, code: 'hosted-login-failed' }))
      .mockResolvedValueOnce({ result: { status: 'committed' }, settings_section: { section: 'grazing', state: 'answered', saved: true, state_recorded: false } }) });
    const card = renderPreviewCard(SETTINGS_PREVIEW, { operationId: OP, api, newKey: () => 'key-same-abcdef' });
    q(card, 'guided-approve').click();
    await flush();
    expect(q(card, 'guided-preview-status').textContent).toBe(t('onboarding.guided.error.hostedLoginFailed')); // slice 5: its own line
    q(card, 'guided-approve').click();
    await flush();
    expect(api.approve.mock.calls.map((c) => c[2])).toEqual(['key-same-abcdef', 'key-same-abcdef']);
    expect(q(card, 'guided-preview-status').textContent).toMatch(/^Your settings were saved\./);
  });

  it('a bulk preview shows counts, rows, errors and pages through preview_page', async () => {
    const api = fakeApi({ previewPage: vi.fn(async () => ({ page: 2, rows: [{ row: 26, after: { name: 'Paddock 26' } }] })) });
    const card = renderPreviewCard({ tool: 'bulk_insert', table: 'locations', preview_id: 'gtp_LivePreviewId0123456789abcdef', label: 'Add 60 locations', counts: { rows: 60, duplicates: 2 }, page: 1, total_pages: 3, rows: [{ row: 1, after: { name: 'Paddock 1', area_hectares: 4 } }], errors: [{ row: 7, message: 'name is required' }] }, { operationId: OP, api, newKey: () => 'k-abcdefgh' });
    expect(card.textContent).toContain('60 paddocks to add: please review');
    expect(q(card, 'guided-preview-counts').textContent).toBe('60 rows · 2 duplicates');
    expect(q(card, 'guided-preview-errors').textContent).toContain('Row 7: name is required');
    q(card, 'guided-preview-next').click();
    await flush();
    expect(api.previewPage).toHaveBeenCalledWith(OP, 'gtp_LivePreviewId0123456789abcdef', 2);
    expect(q(card, 'guided-preview-rows').textContent).toContain('Paddock 26');
  });

  it('Keep current and Skip are the farmer\'s own buttons on the checklist (settings_section)', async () => {
    const api = fakeApi();
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    q(root, 'guided-input').value = 'go';
    q(root, 'guided-send').click();
    await flush();
    const grazing = qa(root, 'guided-section').find((r) => r.dataset.section === 'grazing');
    q(grazing, 'guided-skip').click();
    await flush();
    expect(api.settingsSection).toHaveBeenCalledWith(OP, 'grazing', 'skipped');
    const season = qa(root, 'guided-section').find((r) => r.dataset.section === 'season');
    expect(q(season, 'guided-skip')).toBeNull();
    q(season, 'guided-keep-current').click();
    await flush();
    expect(api.settingsSection).toHaveBeenLastCalledWith(OP, 'season', 'answered');
    const feeding = qa(root, 'guided-section').find((r) => r.dataset.section === 'feeding');
    expect(q(feeding, 'guided-keep-current')).toBeNull();
  });

  it('refusals and stream errors show plain words; a broken stream re-reads the transcript', async () => {
    const api = fakeApi({
      turn: vi.fn()
        // §18.4: the automatic kickoff on this empty session is the first turn call.
        .mockImplementationOnce(async (_o, _t, onEvent) => onEvent({ event: 'delta', data: { text: 'Hello from the guide.' } }))
        .mockRejectedValueOnce(Object.assign(new Error('x'), { status: 429, code: 'onboarding-limit-session' }))
        .mockImplementationOnce(async (_o, _t, onEvent) => onEvent({ event: 'error', data: { code: 'turn-timeout' } })),
      history: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ speaker: 'user', text: 'second' }]),
    });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    q(root, 'guided-input').value = 'first';
    q(root, 'guided-send').click();
    await flush();
    expect(root.textContent).toContain('This setup session has used its allowance. Ask GTHO support to extend it.');
    q(root, 'guided-input').value = 'second';
    q(root, 'guided-send').click();
    await flush();
    expect(api.history).toHaveBeenCalledTimes(2);
    expect(qa(root, 'guided-bubble-user').map((b) => b.textContent)).toEqual(['second']);
    expect(root.textContent).not.toMatch(/turn-timeout|onboarding-limit/);
  });

  it('"Leave for now" closes the chat and calls onLeave (the dashboard)', async () => {
    const onLeave = vi.fn();
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api: fakeApi(), onLeave, root, isOnline: () => true });
    await flush();
    expect(q(root, 'guided-leave').textContent).toBe('Leave for now');
    q(root, 'guided-leave').click();
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(q(root, 'guided-chat')).toBeNull();
  });

  it('labels settings columns in plain words', () => {
    expect(columnLabel('default_au_weight_kg')).toBe(t('settings.auWeight'));
    expect(columnLabel('return_to_cycle_days_sheep')).toBe('Sheep: Return-to-cycle days');
  });
});

describe('the hand-off waits for the operation and owner membership acks (T3)', () => {
  const operations = [{ id: OP }];
  const members = [{ id: 'm1', operationId: OP, userId: 'u1', role: 'owner' }];
  it('ready only when both rows are acked', () => {
    expect(bootstrapAcked({ userId: 'u1', operations, members, unacked: [] })).toEqual({ ready: true, operationId: OP });
    expect(bootstrapAcked({ userId: 'u1', operations, members, unacked: [{ table: 'operation_members', id: 'm1' }] }).ready).toBe(false);
    expect(bootstrapAcked({ userId: 'u1', operations, members, unacked: [{ table: 'operations', id: OP }] }).ready).toBe(false);
    expect(bootstrapAcked({ userId: 'u2', operations, members, unacked: [] }).ready).toBe(false);
  });
});

describe('Settings → Guided setup (§3.3, §15 ruling 7, T33)', () => {
  it('renders nothing and asks nothing below schema 65', () => {
    const api = fakeApi();
    expect(renderGuidedSetupSection(OP, async () => 'owner', { api, released: 64 })).toBeNull();
    expect(api.sessions).not.toHaveBeenCalled();
  });

  it('offline: the offline message in place of Start', async () => {
    const api = fakeApi();
    const card = renderGuidedSetupSection(OP, async () => 'owner', { api, released: 65, isOnline: () => false });
    await flush();
    expect(q(card, 'guided-settings-offline').textContent).toBe('Connect to the internet to start your guided setup.');
    expect(q(card, 'guided-settings-start')).toBeNull();
  });

  it('owner: Start when allowed; Open, Extend and End (confirmed) on an active session', async () => {
    const opened = [];
    const startApi = fakeApi({ sessions: vi.fn(async () => ({ sessions: [], can_start: true })) });
    const startCard = renderGuidedSetupSection(OP, async () => 'owner', { api: startApi, released: 65, isOnline: () => true, openChat: (o) => opened.push(o) });
    await flush();
    q(startCard, 'guided-settings-start').click();
    await flush();
    expect(startApi.start).toHaveBeenCalledWith(OP);
    expect(opened).toHaveLength(1);

    const api = fakeApi();
    const confirmFn = vi.fn(() => true);
    const card = renderGuidedSetupSection(OP, async () => 'owner', { api, released: 65, isOnline: () => true, confirmFn, openChat: (o) => opened.push(o) });
    await flush();
    expect(qa(card, 'guided-session').map((s) => s.dataset.status)).toEqual(['active']);
    q(card, 'guided-extend').click();
    await flush();
    expect(api.extend).toHaveBeenCalledWith(OP);
    q(card, 'guided-end').click();
    await flush();
    expect(confirmFn).toHaveBeenCalled();
    expect(api.end).toHaveBeenCalledWith(OP);
    q(card, 'guided-open').click();
    await flush();
    expect(opened).toHaveLength(2);
  });

  it('members see the session list only', async () => {
    const card = renderGuidedSetupSection(OP, async () => 'team_member', { api: fakeApi(), released: 65, isOnline: () => true, guided60Released: true });
    await flush();
    expect(qa(card, 'guided-session')).toHaveLength(1);
    for (const id of ['guided-open', 'guided-extend', 'guided-end', 'guided-settings-start', 'guided-open-for-60']) expect(q(card, id)).toBeNull();
  });

  it('before the 60-day window is released, Extend stays and the hint is absent', async () => {
    const card = renderGuidedSetupSection(OP, async () => 'owner', { api: fakeApi(), released: 65, isOnline: () => true, guided60Released: false });
    await flush();
    expect(q(card, 'guided-open')).not.toBeNull();
    expect(q(card, 'guided-extend')).not.toBeNull();
    expect(q(card, 'guided-end')).not.toBeNull();
    expect(q(card, 'guided-open-for-60')).toBeNull();
  });

  it('once released, a session already at its end date hides Extend and shows the 60-day hint', async () => {
    const session = { ...SESSION, expires_at: '2027-02-05T07:00:00.000Z', max_expires_at: '2027-02-05T07:00:00.000Z' };
    const api = fakeApi({ sessions: vi.fn(async () => ({ sessions: [session], enabled: true, assistant_ready: true, can_start: false })) });
    const card = renderGuidedSetupSection(OP, async () => 'owner', { api, released: 65, isOnline: () => true, guided60Released: true });
    await flush();
    expect(q(card, 'guided-open')).not.toBeNull();
    expect(q(card, 'guided-extend')).toBeNull();
    expect(q(card, 'guided-end')).not.toBeNull();
    const date = new Date(session.expires_at).toLocaleString();
    expect(q(card, 'guided-open-for-60').textContent).toBe(t('onboarding.guided.openFor60', { date }));
    expect(qa(card, 'guided-session')[0].textContent).toContain(t('onboarding.guided.sessionEnds', { when: date }));
  });

  it('once released, a session that still has room shows Extend and the 60-day hint', async () => {
    const card = renderGuidedSetupSection(OP, async () => 'owner', { api: fakeApi(), released: 65, isOnline: () => true, guided60Released: true });
    await flush();
    expect(q(card, 'guided-open')).not.toBeNull();
    expect(q(card, 'guided-extend')).not.toBeNull();
    expect(q(card, 'guided-end')).not.toBeNull();
    expect(q(card, 'guided-open-for-60').textContent).toBe(t('onboarding.guided.openFor60', { date: new Date(SESSION.expires_at).toLocaleString() }));
  });
});

describe('§18.4 B8: the assistant speaks first (client kickoff)', () => {
  const kickoffCalls = (api) => api.turn.mock.calls.filter((c) => c[3]?.kickoff === true);
  const notes = (root) => qa(root, 'guided-note').map((n) => n.textContent);
  const greeting = async (_o, _t, onEvent) => {
    onEvent({ event: 'delta', data: { text: 'Welcome to Tim Test Farm. ' } });
    onEvent({ event: 'delta', data: { text: 'Where would you like to start?' } });
    onEvent({ event: 'done', data: { turn_index: 0, paused: null } });
  };

  it('empty history: calls turn once with kickoff:true and renders the streamed greeting in the first bubble', async () => {
    const api = fakeApi({ turn: vi.fn(greeting) });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    expect(api.turn).toHaveBeenCalledTimes(1);
    expect(kickoffCalls(api)).toHaveLength(1);
    expect(api.turn.mock.calls[0][1]).toBeNull();
    expect(qa(root, 'guided-bubble-assistant').map((b) => b.textContent)).toEqual(['Welcome to Tim Test Farm. Where would you like to start?']);
    expect(notes(root)).not.toContain(en.onboarding.guided.starting);
    expect(notes(root)).not.toContain(en.onboarding.guided.chatIntro);
    expect(notes(root)).not.toContain(en.onboarding.guided.kickoffFailed);
    expect(q(root, 'guided-input')).not.toBeNull();
  });

  it('with history (reload, Continue setup) it does not call kickoff and keeps the earlier turns', async () => {
    const api = fakeApi({
      turn: vi.fn(greeting),
      history: vi.fn(async () => [{ speaker: 'assistant', text: 'Welcome back.' }, { speaker: 'user', text: 'Paddocks' }]),
    });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    expect(kickoffCalls(api)).toHaveLength(0);
    expect(qa(root, 'guided-bubble-assistant').map((b) => b.textContent)).toEqual(['Welcome back.']);
  });

  it('when the history could not be read, it does not kick off and shows the old hint', async () => {
    const api = fakeApi({ turn: vi.fn(greeting), history: vi.fn(async () => { throw new Error('offline'); }) });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    expect(api.turn).not.toHaveBeenCalled();
    expect(notes(root)).toContain(en.onboarding.guided.chatIntro);
  });

  it('a refused kickoff shows the composer, the old hint and the fallback line; no second automatic call in the same open', async () => {
    const api = fakeApi({ turn: vi.fn(async () => { throw Object.assign(new Error('x'), { status: 429, code: 'onboarding-limit-rate' }); }) });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    expect(api.turn).toHaveBeenCalledTimes(1);
    expect(q(root, 'guided-input')).not.toBeNull();
    expect(q(root, 'guided-send').disabled).toBe(false);
    expect(notes(root)).toEqual(expect.arrayContaining([en.onboarding.guided.chatIntro, en.onboarding.guided.kickoffFailed]));
    expect(root.querySelector('[data-testid="guided-error"]')).toBeNull();
    q(root, 'guided-input').value = 'Hello';
    q(root, 'guided-send').click();
    await flush();
    expect(kickoffCalls(api)).toHaveLength(1);
  });

  it('an error event during the kickoff falls back the same way, even after a partial greeting', async () => {
    const api = fakeApi({
      turn: vi.fn(async (_o, _t, onEvent) => {
        onEvent({ event: 'delta', data: { text: 'Welc' } });
        onEvent({ event: 'error', data: { code: 'turn-failed' } });
      }),
    });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    expect(api.turn).toHaveBeenCalledTimes(1);
    expect(notes(root)).toContain(en.onboarding.guided.kickoffFailed);
    expect(root.textContent).not.toContain('turn-failed');
  });

  it('a stream that ends with no assistant text falls back', async () => {
    const api = fakeApi({ turn: vi.fn(async (_o, _t, onEvent) => onEvent({ event: 'done', data: { turn_index: 0, paused: null } })) });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    expect(notes(root)).toContain(en.onboarding.guided.kickoffFailed);
  });

  it('409 kickoff-not-needed reloads the history instead of falling back', async () => {
    const api = fakeApi({
      turn: vi.fn(async () => { throw Object.assign(new Error('x'), { status: 409, code: 'kickoff-not-needed' }); }),
      history: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ speaker: 'assistant', text: 'Hello from the other tab.' }]),
    });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    expect(api.history).toHaveBeenCalledTimes(2);
    expect(qa(root, 'guided-bubble-assistant').map((b) => b.textContent)).toEqual(['Hello from the other tab.']);
    expect(notes(root)).not.toContain(en.onboarding.guided.kickoffFailed);
    expect(kickoffCalls(api)).toHaveLength(1);
  });

  it('api.turn with kickoff sends {action:turn, operation_id, kickoff:true} and no text field', async () => {
    const body = 'event: delta\ndata: {"text":"Hi"}\n\nevent: done\ndata: {"turn_index":0,"paused":null}\n\n';
    const fetch = vi.fn(async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    const api = createOnboardingApi({ supabaseUrl: 'https://x.test/', anonKey: 'anon', getAccessToken: async () => 'owner-jwt', fetch });
    await api.turn(OP, null, () => {}, { kickoff: true });
    const sent = JSON.parse(fetch.mock.calls[0][1].body);
    expect(sent).toEqual({ action: 'turn', operation_id: OP, kickoff: true });
  });

  it('the fallback copy is exact', () => {
    expect(en.onboarding.guided.starting).toBe('Starting your setup…');
    expect(en.onboarding.guided.kickoffFailed).toBe("I couldn't start the chat on my own. Type a message to begin.");
  });
});

describe('#705 deferred item (Design ruling): §18.7 short notice on the chat start screen', () => {
  const noSession = () => fakeApi({ sessions: vi.fn(async () => ({ sessions: [], enabled: true, assistant_ready: true, can_start: true })) });
  function expectNoticeAboveStart(root) {
    const panel = q(root, 'guided-start-panel');
    expect(panel).not.toBeNull();
    const notices = qa(panel, 'guided-ai-notice-short');
    expect(notices).toHaveLength(1);
    expect(notices[0].textContent).toBe(en.onboarding.guided.aiNoticeShort);
    expect(notices[0].classList.contains('guided-ai-notice')).toBe(true);
    const start = q(panel, 'guided-start');
    expect(start).not.toBeNull();
    // notice precedes the Start control in document order
    expect(notices[0].compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }

  it('chat start panel (bootstrap hand-off entry): the short notice is above Start', async () => {
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api: noSession(), onLeave: () => {}, root, isOnline: () => true });
    await flush();
    expectNoticeAboveStart(root);
  });

  it('Dashboard setup card entry: opening the chat lands on the start panel with the notice above Start', async () => {
    const { renderSetupCard } = await import('../../../src/features/onboarding/client/setup-card.js');
    const setup = { status: 'not_started', role: 'owner', enabled: true, assistant_ready: true, session_active: false, show_prompt: true, can_start: true, can_finish: false, can_dismiss: true, progress: { done: 0, total: 12 }, items: [] };
    const api = { ...noSession(), setup: vi.fn(async () => setup) };
    const root = document.createElement('div');
    const card = renderSetupCard(OP, {
      api, released: 66, isOnline: () => true,
      openChat: (o) => openGuidedChat({ ...o, root }),
    });
    document.body.appendChild(card);
    await flush();
    const btn = q(card, 'setup-card-continue');
    expect(btn).not.toBeNull();
    btn.click();
    await flush();
    expectNoticeAboveStart(root);
  });

  it('Settings → Guided setup entry: opening the chat lands on the start panel with the notice above Start', async () => {
    const api = noSession();
    const root = document.createElement('div');
    const card = renderGuidedSetupSection(OP, async () => 'owner', {
      api, released: 66, isOnline: () => true,
      openChat: (o) => openGuidedChat({ ...o, root }),
    });
    document.body.appendChild(card);
    await flush();
    const btn = q(card, 'guided-settings-start');
    expect(btn).not.toBeNull();
    btn.click();
    await flush();
    expectNoticeAboveStart(root);
  });

  it('the start panel uses the same en.json key as Settings, not a copy', async () => {
    const { readFileSync } = await import('node:fs');
    const chat = readFileSync('src/features/onboarding/client/chat.js', 'utf8');
    expect((chat.match(/onboarding\.guided\.aiNoticeShort/g) ?? []).length).toBe(1);
    const enText = readFileSync('src/i18n/locales/en.json', 'utf8');
    expect((enText.match(/"aiNoticeShort":/g) ?? []).length).toBe(1);
  });
});

describe('guided setup chat polish (brief 2026-12-10, item 4b): a newer card with the same label replaces the earlier one', () => {
  const HISTORY = [{ speaker: 'user', text: 'hi' }];
  const previewWith = (id, label) => ({ ...SETTINGS_PREVIEW, preview_id: id, label });
  const turnOf = (...previews) => vi.fn(async (_op, _text, onEvent) => {
    for (const p of previews) onEvent({ event: 'preview', data: p });
    onEvent({ event: 'done', data: { turn_index: 3, paused: null } });
  });
  async function openChat(api) {
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    return root;
  }
  async function send(root, text) {
    q(root, 'guided-input').value = text;
    q(root, 'guided-send').click();
    await flush();
  }

  it('a second preview with the same label marks the first card replaced and hides and disables its Approve', async () => {
    const api = fakeApi({ history: vi.fn(async () => HISTORY), turn: turnOf(previewWith(PREVIEW_ID, 'farm_settings:grazing')) });
    const root = await openChat(api);
    await send(root, 'Set the grazing defaults');
    api.turn = turnOf(previewWith('gtp_SettingsPreview0456', 'farm_settings:grazing'));
    await send(root, 'Make the AU weight 1000');
    const cards = qa(root, 'guided-preview');
    expect(cards).toHaveLength(2);
    expect(cards[0].dataset.state).toBe('replaced');
    expect(q(cards[0], 'guided-preview-replaced').textContent).toBe('Replaced by the newer card below');
    expect(q(cards[0], 'guided-approve').disabled).toBe(true);
    expect(q(cards[0], 'guided-approve').closest('.btn-row').hidden).toBe(true);
    expect(cards[1].dataset.state).toBe('open');
    expect(q(cards[1], 'guided-preview-replaced')).toBeNull();
    expect(q(cards[1], 'guided-approve').disabled).toBe(false);
  });

  it('a preview with a different label does not replace the earlier card', async () => {
    const api = fakeApi({ history: vi.fn(async () => HISTORY), turn: turnOf(previewWith(PREVIEW_ID, 'farm_settings:grazing'), previewWith('gtp_SettingsPreview0789', 'farm_settings:feeding')) });
    const root = await openChat(api);
    await send(root, 'Set the grazing and feeding defaults');
    const cards = qa(root, 'guided-preview');
    expect(cards.map((c) => c.dataset.state)).toEqual(['open', 'open']);
    expect(qa(root, 'guided-preview-replaced')).toHaveLength(0);
  });

  it('Approve on the new card posts the new preview id; a replaced card does not approve', async () => {
    const api = fakeApi({ history: vi.fn(async () => HISTORY), turn: turnOf(previewWith(PREVIEW_ID, 'farm_settings:grazing'), previewWith('gtp_SettingsPreview0456', 'farm_settings:grazing')) });
    const root = await openChat(api);
    await send(root, 'Set the grazing defaults');
    const cards = qa(root, 'guided-preview');
    q(cards[0], 'guided-approve').click();
    await flush();
    expect(api.approve).not.toHaveBeenCalled();
    q(cards[1], 'guided-approve').click();
    await flush();
    expect(api.approve).toHaveBeenCalledTimes(1);
    expect(api.approve.mock.calls[0].slice(0, 2)).toEqual([OP, 'gtp_SettingsPreview0456']);
  });

  it('a saved earlier card stays saved when a newer card with the same label arrives', async () => {
    const api = fakeApi({ history: vi.fn(async () => HISTORY), turn: turnOf(previewWith(PREVIEW_ID, 'farm_settings:grazing')) });
    const root = await openChat(api);
    await send(root, 'Set the grazing defaults');
    q(qa(root, 'guided-preview')[0], 'guided-approve').click();
    await flush();
    api.turn = turnOf(previewWith('gtp_SettingsPreview0456', 'farm_settings:grazing'));
    await send(root, 'Change it again');
    const cards = qa(root, 'guided-preview');
    expect(cards[0].dataset.state).toBe('saved');
    expect(q(cards[0], 'guided-preview-replaced')).toBeNull();
  });

  it("the farmer's own reply is written into the user bubble as text", async () => {
    const api = fakeApi({ history: vi.fn(async () => HISTORY) });
    const root = await openChat(api);
    await send(root, 'My reply');
    expect(qa(root, 'guided-bubble-user').map((b) => b.textContent)).toEqual(['hi', 'My reply']);
  });
});

describe('guided setup chat polish item 5 (Design ruling, #711 comment 4356): after Approve the app starts one after-Approve turn', () => {
  const HISTORY = [{ speaker: 'user', text: 'hi' }];
  const previewWith = (id, label) => ({ ...SETTINGS_PREVIEW, preview_id: id, label });
  async function openChat(api) {
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    return root;
  }
  async function send(root, text) {
    q(root, 'guided-input').value = text;
    q(root, 'guided-send').click();
    await flush();
  }
  const afterApproveCalls = (api) => api.turn.mock.calls.filter((c) => c[3]?.afterApprove === true);

  it('two same-label cards: approving the new one fires exactly one after-Approve turn with the label, and renders the reply', async () => {
    const turn = vi.fn(async (_op, _text, onEvent, opts) => {
      if (opts?.afterApprove) {
        onEvent({ event: 'delta', data: { text: 'Your grazing settings are saved. Next: Feeding and forage.' } });
        onEvent({ event: 'done', data: { turn_index: 5, paused: null } });
        return;
      }
      onEvent({ event: 'preview', data: previewWith(PREVIEW_ID, 'farm_settings:grazing') });
      onEvent({ event: 'preview', data: previewWith('gtp_SettingsPreview0456', 'farm_settings:grazing') });
      onEvent({ event: 'done', data: { turn_index: 3, paused: null } });
    });
    const api = fakeApi({ history: vi.fn(async () => HISTORY), turn });
    const root = await openChat(api);
    await send(root, 'Set the grazing defaults');
    const cards = qa(root, 'guided-preview');
    expect(cards.map((c) => c.dataset.state)).toEqual(['replaced', 'open']);
    q(cards[1], 'guided-approve').click();
    await flush();
    await flush();
    expect(afterApproveCalls(api)).toHaveLength(1);
    expect(afterApproveCalls(api)[0][3]).toMatchObject({ afterApprove: true, label: 'farm_settings:grazing' });
    expect(qa(root, 'guided-bubble-assistant').map((b) => b.textContent)).toContain('Your grazing settings are saved. Next: Feeding and forage.');
  });

  it('an Approve while a turn is in flight queues the after-Approve turn and runs it once after that turn', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    let calls = 0;
    const turn = vi.fn(async (_op, _text, onEvent, opts) => {
      calls += 1;
      if (opts?.afterApprove) {
        onEvent({ event: 'delta', data: { text: 'Saved.' } });
        return;
      }
      if (calls === 1) {
        onEvent({ event: 'preview', data: previewWith(PREVIEW_ID, 'farm_settings:grazing') });
        return;
      }
      await gate; // the farmer's next message is still being answered
    });
    const api = fakeApi({ history: vi.fn(async () => HISTORY), turn });
    const root = await openChat(api);
    await send(root, 'Set the grazing defaults');
    const pending = send(root, 'What is next?');
    await flush();
    q(qa(root, 'guided-preview')[0], 'guided-approve').click();
    await flush();
    expect(afterApproveCalls(api)).toHaveLength(0);
    release();
    await pending;
    await flush();
    await flush();
    expect(afterApproveCalls(api)).toHaveLength(1);
  });

  it('api.turn with afterApprove sends {action:turn, operation_id, after_approve:true, label} and no text field', async () => {
    const body = 'event: delta\ndata: {"text":"Saved."}\n\nevent: done\ndata: {"turn_index":1,"paused":null}\n\n';
    const fetch = vi.fn(async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    const api = createOnboardingApi({ supabaseUrl: 'https://x.test/', anonKey: 'anon', getAccessToken: async () => 'owner-jwt', fetch });
    await api.turn(OP, null, () => {}, { afterApprove: true, label: 'farm_settings:grazing' });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ action: 'turn', operation_id: OP, after_approve: true, label: 'farm_settings:grazing' });
  });
});

describe('guided setup chat polish item 6 (Tim t2198u, t2199u): one summary card for every settings section', () => {
  const NO_DIFF = { ...SETTINGS_PREVIEW, settings: { ...SETTINGS_PREVIEW.settings, no_changes: true, columns: [
    { column: 'default_au_weight_kg', unit: 'lbs', before: 1001, after: 1001, changed: false },
    { column: 'recovery_required', unit: null, before: true, after: true, changed: false },
  ] } };

  it('a changed field shows prior → requested; an unchanged field shows only its value', () => {
    const card = renderPreviewCard(SETTINGS_PREVIEW, { operationId: OP, api: fakeApi() });
    const [changed, unchanged] = qa(card, 'guided-preview-column');
    expect(q(changed, 'guided-preview-before').textContent).toBe('1001 lbs');
    expect(q(changed, 'guided-preview-after').textContent).toBe('1100 lbs');
    expect(changed.textContent).toContain('→');
    expect(q(unchanged, 'guided-preview-value').textContent).toBe('Yes');
    expect(unchanged.textContent).not.toContain('→');
    expect(q(card, 'guided-preview-no-changes')).toBeNull();
  });

  it('a no-diff settings card says "(no changes)" on the title and carries Approve and Skip section', () => {
    const card = renderPreviewCard(NO_DIFF, { operationId: OP, api: fakeApi() });
    expect(card.textContent).toContain('(no changes)');
    expect(q(card, 'guided-preview-no-changes')).toBeNull();
    expect(q(card, 'guided-approve')).not.toBeNull();
    expect(q(card, 'guided-skip-section').textContent).toBe('Skip section');
  });

  it('Skip section marks the section skipped through settings_section, then starts one after-Approve turn', async () => {
    const api = fakeApi();
    const skipped = [];
    const card = renderPreviewCard(NO_DIFF, { operationId: OP, api, onSkipped: (reply, label) => skipped.push([label, reply.settings_sections]) });
    q(card, 'guided-skip-section').click();
    await flush();
    expect(api.settingsSection).toHaveBeenCalledWith(OP, 'grazing', 'skipped');
    expect(api.approve).not.toHaveBeenCalled();
    expect(card.dataset.state).toBe('skipped');
    expect(q(card, 'guided-approve').hidden || q(card, 'guided-approve').closest('[hidden]') !== null).toBe(true);
    expect(skipped).toHaveLength(1);
    expect(skipped[0][0]).toBe('farm_settings:grazing');
  });

  it('a non-settings card has no Skip section button', () => {
    const card = renderPreviewCard({ ...SETTINGS_PREVIEW, label: 'Add 3 paddocks', settings: undefined }, { operationId: OP, api: fakeApi() });
    expect(q(card, 'guided-skip-section')).toBeNull();
  });

  it('Skip section in the chat starts one after-Approve turn with the card label', async () => {
    const turn = vi.fn(async (_op, _text, onEvent, opts) => {
      if (opts?.afterApprove) {
        onEvent({ event: 'delta', data: { text: 'Skipped grazing. Next: Feeding and forage.' } });
        return;
      }
      onEvent({ event: 'preview', data: NO_DIFF });
      onEvent({ event: 'done', data: { turn_index: 3, paused: null } });
    });
    const api = fakeApi({ history: vi.fn(async () => [{ speaker: 'user', text: 'hi' }]), turn });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    q(root, 'guided-input').value = 'keep it';
    q(root, 'guided-send').click();
    await flush();
    q(root, 'guided-skip-section').click();
    await flush();
    await flush();
    const after = api.turn.mock.calls.filter((c) => c[3]?.afterApprove === true);
    expect(after).toHaveLength(1);
    expect(after[0][3].label).toBe('farm_settings:grazing');
  });
});

describe('guided chat polish review follow-ups (Design comment 4380)', () => {
  const deferred = () => { let resolve; let reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; };

  it('while Approve is in flight, Skip section is disabled too; both come back if Approve fails', async () => {
    const gate = deferred();
    const api = fakeApi({ approve: vi.fn(() => gate.promise) });
    const card = renderPreviewCard(SETTINGS_PREVIEW, { operationId: OP, api });
    q(card, 'guided-approve').click();
    await flush();
    expect(q(card, 'guided-approve').disabled).toBe(true);
    expect(q(card, 'guided-skip-section').disabled).toBe(true);
    q(card, 'guided-skip-section').click();
    await flush();
    expect(api.settingsSection).not.toHaveBeenCalled();
    gate.reject(Object.assign(new Error('down'), { status: 500, code: 'server' }));
    await flush();
    expect(q(card, 'guided-approve').disabled).toBe(false);
    expect(q(card, 'guided-skip-section').disabled).toBe(false);
  });

  it('while Skip section is in flight, Approve is disabled too; both come back if Skip fails', async () => {
    const gate = deferred();
    const api = fakeApi({ settingsSection: vi.fn(() => gate.promise) });
    const card = renderPreviewCard(SETTINGS_PREVIEW, { operationId: OP, api });
    q(card, 'guided-skip-section').click();
    await flush();
    expect(q(card, 'guided-skip-section').disabled).toBe(true);
    expect(q(card, 'guided-approve').disabled).toBe(true);
    q(card, 'guided-approve').click();
    await flush();
    expect(api.approve).not.toHaveBeenCalled();
    gate.reject(Object.assign(new Error('down'), { status: 500, code: 'server' }));
    await flush();
    expect(q(card, 'guided-approve').disabled).toBe(false);
    expect(q(card, 'guided-skip-section').disabled).toBe(false);
  });

  it('Skip section in the chat starts one after-Approve turn with outcome skipped; Approve sends no outcome', async () => {
    const turn = vi.fn(async (_op, _text, onEvent) => {
      onEvent({ event: 'preview', data: { ...SETTINGS_PREVIEW, preview_id: PREVIEW_ID, label: 'farm_settings:grazing' } });
      onEvent({ event: 'done', data: { turn_index: 3, paused: null } });
    });
    const api = fakeApi({ history: vi.fn(async () => [{ speaker: 'user', text: 'hi' }]), turn });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    q(root, 'guided-input').value = 'skip grazing';
    q(root, 'guided-send').click();
    await flush();
    q(root, 'guided-skip-section').click();
    await flush();
    await flush();
    const after = api.turn.mock.calls.filter((c) => c[3]?.afterApprove === true);
    expect(after).toHaveLength(1);
    expect(after[0][3]).toMatchObject({ afterApprove: true, label: 'farm_settings:grazing', outcome: 'skipped' });
  });

  it('api.turn sends outcome skipped only when asked', async () => {
    const body = 'event: done\ndata: {}\n\n';
    const fetch = vi.fn(async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    {
      const api = createOnboardingApi({ supabaseUrl: 'https://x.test/', anonKey: 'anon', getAccessToken: async () => 'owner-jwt', fetch });
      await api.turn(OP, null, () => {}, { afterApprove: true, label: 'farm_settings:grazing', outcome: 'skipped' });
      expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ action: 'turn', operation_id: OP, after_approve: true, label: 'farm_settings:grazing', outcome: 'skipped' });
      await api.turn(OP, null, () => {}, { afterApprove: true, label: 'farm_settings:grazing', outcome: 'approved' });
      expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ action: 'turn', operation_id: OP, after_approve: true, label: 'farm_settings:grazing' });
    }
  });
});

describe('OI-0323 Q-P1 (R7 a to d): the assistant speaks first when an unfinished setup chat is reopened (client)', () => {
  const FEEDING_CARD = { ...SETTINGS_PREVIEW, label: 'farm_settings:feeding', settings: { section: 'feeding', unit_system: 'imperial', no_changes: true, columns: [{ column: 'feed_day_goal', unit: 'days', before: 90, after: 90, changed: false }] } };
  const resumeCalls = (api) => api.turn.mock.calls.filter((c) => c[3]?.resume === true);
  const kickoffOf = (api) => api.turn.mock.calls.filter((c) => c[3]?.kickoff === true);
  const notes = (root) => qa(root, 'guided-note').map((n) => n.textContent);
  const HISTORY = [{ speaker: 'assistant', text: 'Welcome. Grazing is done.' }, { speaker: 'user', text: 'ok' }];
  const resumeTurn = async (_o, _t, onEvent) => {
    onEvent({ event: 'sections', data: { sections: SECTIONS } });
    onEvent({ event: 'delta', data: { text: 'These are your feeding settings. ' } });
    onEvent({ event: 'tool', data: { name: 'set_farm_settings', status: 'running' } });
    onEvent({ event: 'preview', data: FEEDING_CARD });
    onEvent({ event: 'delta', data: { text: 'Press Approve to keep them.' } });
    onEvent({ event: 'done', data: { turn_index: 3, paused: null } });
  };
  const open = async (over = {}, opts = {}) => {
    const api = fakeApi({ allowResume: true, history: vi.fn(async () => HISTORY), turn: vi.fn(resumeTurn), ...over });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true, ...opts });
    await flush();
    return { api, root };
  };

  it('a: opening a chat that has turns sends exactly one resume turn (no kickoff, no text); the history, the walk-through and one open Feeding card are on screen, in that order', async () => {
    const { api, root } = await open();
    expect(resumeCalls(api)).toHaveLength(1);
    expect(kickoffOf(api)).toHaveLength(0);
    expect(api.turn).toHaveBeenCalledTimes(1);
    expect(api.turn.mock.calls[0][1]).toBeNull();
    expect(api.turn.mock.calls[0][3]).toEqual({ resume: true });
    expect(qa(root, 'guided-bubble-assistant').map((b) => b.textContent)).toEqual(['Welcome. Grazing is done.', 'These are your feeding settings. ', 'Press Approve to keep them.']);
    const cards = qa(root, 'guided-preview');
    expect(cards).toHaveLength(1);
    expect(cards[0].dataset).toMatchObject({ label: 'farm_settings:feeding', state: 'open' });
    expect(q(cards[0], 'guided-approve')).not.toBeNull();
    expect(q(cards[0], 'guided-skip-section')).not.toBeNull();
    // The walk-through's first words, then the card, then the rest of the walk-through.
    const order = [...root.querySelectorAll('[data-testid="guided-bubble-assistant"], [data-testid="guided-preview"]')].map((n) => n.dataset.testid ?? n.getAttribute('data-testid'));
    expect(order).toEqual(['guided-bubble-assistant', 'guided-bubble-assistant', 'guided-preview', 'guided-bubble-assistant']);
    expect(q(root, 'guided-send').disabled).toBe(false);
  });

  it('a: the "cards are no longer shown" line goes away when the card itself is back, and the starting line is gone', async () => {
    const { root } = await open();
    expect(notes(root)).not.toContain(en.onboarding.guided.cardsGone);
    expect(notes(root)).not.toContain(en.onboarding.guided.starting);
    expect(root.textContent).not.toMatch(/resume|not-needed/i);
  });

  it('c: a refused resume (409 resume-not-needed: completed, dismissed, or a record item is next) leaves the chat as it was: the old note, no card, no error, the composer works', async () => {
    const { api, root } = await open({ turn: vi.fn(async () => { throw Object.assign(new Error('x'), { status: 409, code: 'resume-not-needed' }); }) });
    expect(resumeCalls(api)).toHaveLength(1);
    expect(qa(root, 'guided-preview')).toHaveLength(0);
    expect(notes(root)).toContain(en.onboarding.guided.cardsGone);
    expect(notes(root)).not.toContain(en.onboarding.guided.starting);
    expect(root.querySelector('[data-testid="guided-error"]')).toBeNull();
    expect(qa(root, 'guided-bubble-assistant').map((b) => b.textContent)).toEqual(['Welcome. Grazing is done.']);
    expect(q(root, 'guided-send').disabled).toBe(false);
    q(root, 'guided-input').value = 'save';
    q(root, 'guided-send').click();
    await flush();
    expect(resumeCalls(api)).toHaveLength(1);
    expect(api.turn.mock.calls.at(-1)[1]).toBe('save');
  });

  it('d: a resume that fails (provider error event, or a refused call) shows no card and no error wall; the old note stays and there is no automatic retry', async () => {
    const failing = vi.fn(async (_o, _t, onEvent) => { onEvent({ event: 'error', data: { code: 'turn-failed' } }); });
    const { api, root } = await open({ turn: failing });
    expect(resumeCalls(api)).toHaveLength(1);
    expect(qa(root, 'guided-preview')).toHaveLength(0);
    expect(notes(root)).toContain(en.onboarding.guided.cardsGone);
    expect(root.textContent).not.toContain('turn-failed');
    expect(q(root, 'guided-send').disabled).toBe(false);
    const busy = await open({ turn: vi.fn(async () => { throw Object.assign(new Error('x'), { status: 409, code: 'turn-in-progress' }); }) });
    expect(resumeCalls(busy.api)).toHaveLength(1);
    expect(qa(busy.root, 'guided-preview')).toHaveLength(0);
    expect(q(busy.root, 'guided-send').disabled).toBe(false);
  });

  it('no resume on an empty chat (the kickoff runs instead), none when the history could not be read, none on the start screen', async () => {
    const empty = await open({ history: vi.fn(async () => []), turn: vi.fn(async (_o, _t, onEvent) => { onEvent({ event: 'delta', data: { text: 'Welcome.' } }); }) });
    expect(resumeCalls(empty.api)).toHaveLength(0);
    expect(kickoffOf(empty.api)).toHaveLength(1);
    const unread = await open({ history: vi.fn(async () => { throw new Error('offline'); }) });
    expect(unread.api.turn).not.toHaveBeenCalled();
    const none = fakeApi({ allowResume: true, sessions: vi.fn(async () => ({ sessions: [], enabled: true, assistant_ready: true, can_start: true })) });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api: none, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    expect(none.turn).not.toHaveBeenCalled();
  });

  it('b: one resume per chat open; while it runs the composer is locked, and a second card for the same section replaces the first (one open card)', async () => {
    let finish;
    const gate = new Promise((r) => { finish = r; });
    const turn = vi.fn(async (_o, _t, onEvent) => {
      onEvent({ event: 'preview', data: FEEDING_CARD });
      await gate;
      onEvent({ event: 'preview', data: { ...FEEDING_CARD, preview_id: 'gtp_SecondFeedingCard01' } });
      onEvent({ event: 'done', data: { turn_index: 3, paused: null } });
    });
    const api = fakeApi({ allowResume: true, history: vi.fn(async () => HISTORY), turn });
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api, onLeave: () => {}, root, isOnline: () => true });
    await flush();
    expect(q(root, 'guided-send').disabled).toBe(true);
    q(root, 'guided-input').value = 'typing meanwhile';
    q(root, 'guided-send').click();
    await flush();
    expect(api.turn).toHaveBeenCalledTimes(1);
    finish();
    await flush();
    expect(resumeCalls(api)).toHaveLength(1);
    expect(qa(root, 'guided-preview').map((c) => c.dataset.state)).toEqual(['replaced', 'open']);
    expect(qa(root, 'guided-preview').filter((c) => c.dataset.state === 'open')).toHaveLength(1);
    expect(q(root, 'guided-send').disabled).toBe(false);
  });

  it('the resume card works like any card: Approve on it starts the normal after-Approve turn', async () => {
    const turn = vi.fn(async (_o, _t, onEvent, opts) => {
      if (opts?.afterApprove) { onEvent({ event: 'delta', data: { text: 'Saved. Next: Nutrient prices.' } }); return; }
      await resumeTurn(_o, _t, onEvent);
    });
    const { api, root } = await open({ turn, approve: vi.fn(async () => ({ result: { status: 'committed', table: 'farm_settings', label: 'farm_settings:feeding' }, settings_section: { section: 'feeding', state: 'answered', saved: true }, settings_sections: SECTIONS })) });
    q(root, 'guided-approve').click();
    await flush();
    await flush();
    expect(api.turn.mock.calls.filter((c) => c[3]?.afterApprove === true)).toHaveLength(1);
    expect(resumeCalls(api)).toHaveLength(1);
  });

  it('api.turn with resume sends {action:turn, operation_id, resume:true} and no text field', async () => {
    const body = 'event: delta\ndata: {"text":"Hi"}\n\nevent: done\ndata: {"turn_index":0,"paused":null}\n\n';
    const fetch = vi.fn(async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    const api = createOnboardingApi({ supabaseUrl: 'https://x.test/', anonKey: 'anon', getAccessToken: async () => 'owner-jwt', fetch });
    await api.turn(OP, null, () => {}, { resume: true });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ action: 'turn', operation_id: OP, resume: true });
  });

  it('Q-P2: no copy changed. The card label stays Approve and no Keep current label appears on the resume card', async () => {
    const { root } = await open();
    expect(en.onboarding.guided.approve).toBe('Approve');
    expect(q(qa(root, 'guided-preview')[0], 'guided-approve').textContent).toBe('Approve');
    expect(qa(root, 'guided-preview')[0].textContent).not.toMatch(/keep current/i);
  });
});
