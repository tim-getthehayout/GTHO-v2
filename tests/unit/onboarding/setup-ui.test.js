/**
 * @file #437 P6f L11 — the dashboard "Finish setting up your farm" card, Settings → Guided setup's
 * checklist, Finish and Reopen labels (brief ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md §6, §16, §17).
 * Counts come from the function's `setup` answer; non-owners see no buttons; offline shows nothing
 * and makes no request. Synthetic ids only.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import en from '../../../src/i18n/locales/en.json';
import { setLocale } from '../../../src/i18n/i18n.js';
import { renderSetupCard } from '../../../src/features/onboarding/client/setup-card.js';
import { renderGuidedSetupSection } from '../../../src/features/onboarding/client/guided-settings.js';
import { renderSetupChecklist, renderFinishControl, itemLabel } from '../../../src/features/onboarding/client/setup-checklist.js';
import { createOnboardingApi, OnboardingApiError } from '../../../src/features/onboarding/client/api.js';

beforeAll(() => setLocale('en', en));

const OP = '00000000-0000-4000-8000-00000000a001';
const q = (root, id) => root.querySelector(`[data-testid="${id}"]`);
const qa = (root, id) => [...root.querySelectorAll(`[data-testid="${id}"]`)];
const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
const ITEMS = [
  { item_id: 'grazing', kind: 'settings', state: 'answered', stored_state: 'answered', computed_done: null },
  { item_id: 'feeding', kind: 'settings', state: 'todo', stored_state: null, computed_done: null },
  { item_id: 'locations', kind: 'data', state: 'answered', stored_state: null, computed_done: true },
  { item_id: 'groups', kind: 'data', state: 'skipped', stored_state: 'skipped', computed_done: false },
  { item_id: 'animals', kind: 'data', state: 'todo', stored_state: null, computed_done: false },
];
const SETUP = (extra = {}) => ({
  status: 'in_progress', status_reason: null, role: 'owner', enabled: true, assistant_ready: true, session_active: false,
  show_prompt: true, can_start: true, can_finish: true, can_dismiss: true, can_reopen: false, offer_finish: false,
  progress: { done: 4, total: 12 }, items: ITEMS, ...extra,
});
const fakeApi = (setup = SETUP(), extra = {}) => ({
  setup: vi.fn(async () => setup),
  setupItem: vi.fn(async () => setup),
  setupDismiss: vi.fn(async () => ({ ...setup, status: 'dismissed', show_prompt: false })),
  setupFinish: vi.fn(async () => ({ ...setup, status: 'completed', show_prompt: false, ended_session: false, skipped_items: [] })),
  sessions: vi.fn(async () => ({ sessions: [], enabled: true, assistant_ready: true, can_start: true, setup_status: setup.status })),
  start: vi.fn(async () => ({ session: { id: 's1', status: 'active' } })),
  ...extra,
});

describe('L11: the dashboard card', () => {
  it('shows the function\'s counts with Continue and Don\'t show this again; opens the chat', async () => {
    const api = fakeApi();
    const opened = [];
    const slot = renderSetupCard(OP, { api, released: 66, isOnline: () => true, openChat: (o) => opened.push(o) });
    await flush();
    expect(api.setup).toHaveBeenCalledWith(OP);
    expect(q(slot, 'setup-card-title').textContent).toBe('Continue setting up your farm');
    expect(q(slot, 'setup-card-progress').textContent).toBe('4 of 12 done');
    expect(q(slot, 'setup-card-continue').textContent).toBe('Continue');
    expect(q(slot, 'setup-card-dismiss').textContent).toBe('Don\'t show this again');
    q(slot, 'setup-card-continue').click();
    await flush();
    expect(opened).toEqual([expect.objectContaining({ operationId: OP, api })]);
  });

  it('a not_started farm says Start setup', async () => {
    const slot = renderSetupCard(OP, { api: fakeApi(SETUP({ status: 'not_started', progress: { done: 0, total: 12 } })), released: 66, isOnline: () => true });
    await flush();
    expect(q(slot, 'setup-card-title').textContent).toBe('Finish setting up your farm');
    expect(q(slot, 'setup-card-continue').textContent).toBe('Start setup');
    expect(q(slot, 'setup-card-progress').textContent).toBe('0 of 12 done');
  });

  it('Don\'t show this again asks first (§17 copy); No keeps the card, Yes dismisses it', async () => {
    const api = fakeApi();
    const slot = renderSetupCard(OP, { api, released: 66, isOnline: () => true });
    await flush();
    q(slot, 'setup-card-dismiss').click();
    await flush();
    expect(q(slot, 'guided-confirm-text').textContent).toBe('Stop showing setup on your dashboard and menu? You still have 2 of 5 left: Feeding and forage, Animals. Your progress is kept, and you can open guided setup again any time from Settings.');
    expect(q(slot, 'guided-confirm-yes').textContent).toBe('Don\'t show again');
    expect(q(slot, 'guided-confirm-no').textContent).toBe('Keep showing');
    q(slot, 'guided-confirm-no').click();
    await flush();
    expect(api.setupDismiss).not.toHaveBeenCalled();
    expect(q(slot, 'setup-card')).not.toBeNull();
    q(slot, 'setup-card-dismiss').click();
    await flush();
    q(slot, 'guided-confirm-yes').click();
    await flush();
    expect(api.setupDismiss).toHaveBeenCalledWith(OP);
    expect(q(slot, 'setup-card')).toBeNull();
  });

  it('no card when show_prompt is false (finished, hidden, non-owner), offline, on error, or before 066 is released', async () => {
    for (const setup of [SETUP({ show_prompt: false, status: 'completed' }), SETUP({ show_prompt: false, role: 'admin' })]) {
      const slot = renderSetupCard(OP, { api: fakeApi(setup), released: 66, isOnline: () => true });
      await flush();
      expect(slot.children).toHaveLength(0);
    }
    const offlineApi = fakeApi();
    const offline = renderSetupCard(OP, { api: offlineApi, released: 66, isOnline: () => false });
    await flush();
    expect(offline.children).toHaveLength(0);
    expect(offlineApi.setup).not.toHaveBeenCalled();
    const failing = renderSetupCard(OP, { api: fakeApi(SETUP(), { setup: vi.fn(async () => { throw new OnboardingApiError(502, 'onboarding-failed'); }) }), released: 66, isOnline: () => true });
    await flush();
    expect(failing.children).toHaveLength(0);
    const heldApi = fakeApi();
    const held = renderSetupCard(OP, { api: heldApi, released: 65, isOnline: () => true });
    await flush();
    expect(held.children).toHaveLength(0);
    expect(heldApi.setup).not.toHaveBeenCalled();
  });

  it('is the first block inside dashboard-screen, above dashboard-stats', () => {
    const src = readFileSync('src/features/dashboard/index.js', 'utf8');
    const screen = src.indexOf("'data-testid': 'dashboard-screen'");
    const card = src.indexOf('renderSetupCard(operations[0].id)', screen);
    const stats = src.indexOf("'data-testid': 'dashboard-stats'", screen);
    expect(screen).toBeGreaterThan(-1);
    expect(card).toBeGreaterThan(screen);
    expect(card).toBeLessThan(stats);
  });
});

describe('L11: Settings → Guided setup with the lifecycle', () => {
  it('every member sees the status and the full list; non-owners get no buttons', async () => {
    for (const role of ['admin', 'team_member']) {
      const api = fakeApi(SETUP({ role, show_prompt: false, can_start: false, can_finish: false, can_dismiss: false }));
      const card = renderGuidedSetupSection(OP, async () => role, { api, released: 66, isOnline: () => true });
      await flush();
      expect(q(card, 'setup-status').textContent).toBe('In progress');
      expect(qa(card, 'setup-item').map((r) => [r.dataset.item, r.dataset.state])).toEqual([
        ['farmCreated', 'answered'], ['grazing', 'answered'], ['feeding', 'todo'], ['locations', 'answered'], ['groups', 'skipped'], ['animals', 'todo'],
      ]);
      expect(card.querySelectorAll('button')).toHaveLength(0);
    }
  });

  it('the owner gets Keep current / Skip on settings, We don\'t use this on data areas, Finish, and the right Start label', async () => {
    const api = fakeApi();
    const card = renderGuidedSetupSection(OP, async () => 'owner', { api, released: 66, isOnline: () => true });
    await flush();
    expect(q(card, 'guided-settings-start').textContent).toBe('Continue setup');
    const animals = qa(card, 'setup-item').find((r) => r.dataset.item === 'animals');
    expect(q(animals, 'setup-dont-use').textContent).toBe('Skip, none to add');
    q(animals, 'setup-dont-use').click();
    await flush();
    expect(api.setupItem).toHaveBeenCalledWith(OP, 'animals', 'skipped');
    const feeding = qa(card, 'setup-item').find((r) => r.dataset.item === 'feeding');
    expect(q(feeding, 'setup-keep-current')).not.toBeNull();
    expect(q(feeding, 'setup-skip')).not.toBeNull();
    expect(q(card, 'setup-finish').textContent).toBe('Finish setup');
    for (const [status, label] of [['not_started', 'Start guided setup'], ['completed', 'Set up again'], ['dismissed', 'Set up again']]) {
      const c = renderGuidedSetupSection(OP, async () => 'owner', { api: fakeApi(SETUP({ status, can_finish: status === 'not_started' })), released: 66, isOnline: () => true });
      await flush();
      expect(q(c, 'guided-settings-start').textContent).toBe(label);
      expect(!!q(c, 'setup-reopen-note')).toBe(label === 'Set up again');
      expect(q(c, 'setup-status').textContent).toBe({ not_started: 'Not started', completed: 'Finished', dismissed: 'Hidden from dashboard and menu' }[status]);
    }
  });

  it('offline shows the offline line and makes no setup request; at 65 no checklist is shown', async () => {
    const api = fakeApi();
    const card = renderGuidedSetupSection(OP, async () => 'owner', { api, released: 66, isOnline: () => false });
    await flush();
    expect(q(card, 'guided-settings-offline')).not.toBeNull();
    expect(api.setup).not.toHaveBeenCalled();
    const at65 = renderGuidedSetupSection(OP, async () => 'owner', { api, released: 65, isOnline: () => true });
    await flush();
    expect(q(at65, 'setup-checklist')).toBeNull();
    expect(api.setup).not.toHaveBeenCalled();
  });
});

describe('Finish control (§17 copy, Q-L1 B)', () => {
  it('lists the open items in the confirm, retries with confirm_skip_open, and says Setup finished.', async () => {
    const api = fakeApi();
    const onDone = vi.fn();
    const box = renderFinishControl({ api, operationId: OP, setup: SETUP(), onDone });
    document.body.appendChild(box);
    q(box, 'setup-finish').click();
    await flush();
    expect(q(box, 'guided-confirm-text').textContent).toBe('Finish setup? You still have 2 of 5 left: Feeding and forage, Animals. These will be marked skipped. You can open setup again later from Settings → Guided setup.');
    expect([q(box, 'guided-confirm-yes').textContent, q(box, 'guided-confirm-no').textContent]).toEqual(['Finish setup', 'Not yet']);
    q(box, 'guided-confirm-yes').click();
    await flush();
    expect(api.setupFinish).toHaveBeenCalledWith(OP, true);
    expect(q(box, 'setup-finished').textContent).toBe('Setup finished.');
    expect(onDone).toHaveBeenCalled();
  });

  it('offers Finish when everything is done or skipped and uses the nothing-open confirm', async () => {
    const all = ITEMS.map((i) => ({ ...i, state: i.state === 'todo' ? 'skipped' : i.state }));
    const box = renderFinishControl({ api: fakeApi(), operationId: OP, setup: SETUP({ items: all, offer_finish: true }) });
    expect(q(box, 'setup-finish-offer').textContent).toBe('Everything on your checklist is done or skipped. Finish setup?');
    q(box, 'setup-finish').click();
    await flush();
    expect(q(box, 'guided-confirm-text').textContent).toBe('Finish setup? The setup card will no longer show on your dashboard. You can open setup again later from Settings → Guided setup.');
  });

  it('no Finish for a non-owner or a finished farm', () => {
    expect(q(renderFinishControl({ api: fakeApi(), operationId: OP, setup: SETUP({ can_finish: false }) }), 'setup-finish')).toBeNull();
  });

  it('labels: settings sections reuse the chat names; data areas and Farm created use §17', () => {
    expect([itemLabel('grazing'), itemLabel('locations'), itemLabel('batches'), itemLabel('animal_classes')]).toEqual(['Grazing', 'Paddocks', 'Feed on hand', 'Animal classes']);
    const list = renderSetupChecklist(SETUP(), { owner: false });
    expect(qa(list, 'setup-item')[0].textContent).toBe('Farm createdDone');
  });
});

describe('client api for the setup actions', () => {
  it('posts the §16 shapes and surfaces open_items on a 409', async () => {
    const calls = [];
    const fetch = vi.fn(async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      if (body.action === 'setup_finish' && !body.confirm_skip_open) return new Response(JSON.stringify({ error: 'setup-open-items', open_items: ['groups'] }), { status: 409 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const api = createOnboardingApi({ supabaseUrl: 'https://x.test', anonKey: 'anon', getAccessToken: async () => 'jwt', fetch });
    await api.setup(OP);
    await api.setupItem(OP, 'groups', 'untouched');
    await api.setupDismiss(OP);
    const err = await api.setupFinish(OP).catch((e) => e);
    expect([err.status, err.code, err.openItems]).toEqual([409, 'setup-open-items', ['groups']]);
    await api.setupFinish(OP, true);
    expect(calls).toEqual([
      { action: 'setup', operation_id: OP },
      { action: 'setup_item', operation_id: OP, item_id: 'groups', state: 'untouched' },
      { action: 'setup_dismiss', operation_id: OP },
      { action: 'setup_finish', operation_id: OP, confirm_skip_open: false },
      { action: 'setup_finish', operation_id: OP, confirm_skip_open: true },
    ]);
  });
});
