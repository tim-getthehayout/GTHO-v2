/**
 * @file Driver 0.4.3 (brief session_briefs/DRIVER_043_CARD_FIRST_2026-12-13.md §12, §14.3, §15.3, §15.5,
 * §10.1): the setup chat's pinned composer and follow-the-newest scrolling, the app-built resume card
 * replaced by a later card with the same label, the cards-gone note copy, and the "still left" list on
 * the Finish setup and Don't show this again confirms. Synthetic ids only.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { readMainCssSource } from '../../helpers/main-css-source.js';
import en from '../../../src/i18n/locales/en.json';
import { setLocale, t } from '../../../src/i18n/i18n.js';
import { openGuidedChat, NEAR_NEWEST_PX } from '../../../src/features/onboarding/client/chat.js';
import { renderFinishControl, leftConfirmMessage, openItemIds, itemLabel } from '../../../src/features/onboarding/client/setup-checklist.js';
import { renderSetupCard } from '../../../src/features/onboarding/client/setup-card.js';

beforeAll(() => setLocale('en', en));

const OP = '00000000-0000-4000-8000-00000000a043';
const SESSION = { id: '00000000-0000-4000-8000-00000000d043', status: 'active', started_at: '2026-12-13T07:00:00Z', expires_at: '2026-12-20T07:00:00Z', ended_at: null, max_expires_at: '2027-01-12T07:00:00Z' };
const q = (root, id) => root.querySelector('[data-testid="' + id + '"]');
const qa = (root, id) => [...root.querySelectorAll('[data-testid="' + id + '"]')];
const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
const CLIENT = 300;
const card = (previewId) => ({
  tool: 'set_farm_settings', preview_id: previewId, label: 'farm_settings:feeding', table: 'farm_settings', source_document: 'settings walkthrough',
  row_count: 1, counts: null, page: 1, total_pages: 1, rows: [], errors: [], warnings: [],
  settings: { section: 'feeding', unit_system: 'imperial', no_changes: true, columns: [{ column: 'feed_day_goal', unit: 'days', before: 90, after: 90, changed: false }] },
});
const LONG_HISTORY = Array.from({ length: 30 }, (_, i) => ({ speaker: i % 2 ? 'user' : 'assistant', text: 'Turn ' + i }));

/** jsdom has no layout: the scroll height grows with the content, the view is 300px, scrollTop is clamped. */
function stubScroll() {
  const proto = HTMLElement.prototype;
  Object.defineProperty(proto, 'scrollHeight', { configurable: true, get() { return 100 + 40 * this.querySelectorAll('*').length; } });
  Object.defineProperty(proto, 'clientHeight', { configurable: true, get() { return CLIENT; } });
  Object.defineProperty(proto, 'scrollTop', { configurable: true, get() { return this.__top ?? 0; }, set(v) { this.__top = Math.max(0, Math.min(v, this.scrollHeight - CLIENT)); } });
  return () => { delete proto.scrollHeight; delete proto.clientHeight; delete proto.scrollTop; };
}
const atNewest = (main) => main.scrollTop === main.scrollHeight - CLIENT;

function mkApi({ history = LONG_HISTORY, resumeTurn } = {}) {
  return {
    sessions: vi.fn(async () => ({ sessions: [SESSION], enabled: true, assistant_ready: true, can_start: false })),
    history: vi.fn(async () => history),
    settingsSection: vi.fn(async () => ({ settings_sections: [] })),
    approve: vi.fn(async () => ({ result: { status: 'committed', label: 'farm_settings:feeding' }, settings_sections: [] })),
    turn: vi.fn(async (_op, text, onEvent, opts) => {
      if (opts?.resume) return (resumeTurn ?? (async (cb) => { cb({ event: 'delta', data: { text: 'Welcome back.' } }); cb({ event: 'done', data: { turn_index: 40, paused: null } }); }))(onEvent);
      onEvent({ event: 'delta', data: { text: 'Got it: ' } });
      onEvent({ event: 'delta', data: { text: text ?? '' } });
      onEvent({ event: 'done', data: { turn_index: 50, paused: null } });
      return undefined;
    }),
  };
}

describe('driver 0.4.3 §12, §14.3: pinned composer and follow-the-newest scrolling', () => {
  let restore;
  beforeEach(() => { restore = stubScroll(); document.body.innerHTML = ''; });
  afterEach(() => { restore(); document.body.innerHTML = ''; });

  it('layout: the composer (with the send button) and the Finish slot are not inside the scrolling thread; they come after it, in that order', async () => {
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api: mkApi(), root, isOnline: () => true });
    await flush();
    const main = q(root, 'guided-chat-main');
    const dock = q(root, 'guided-chat-dock');
    const compose = root.querySelector('.guided-compose');
    expect(main.contains(compose)).toBe(false);
    expect(main.contains(q(root, 'guided-finish-slot'))).toBe(false);
    expect(main.contains(q(root, 'guided-messages'))).toBe(true);
    expect(main.contains(q(root, 'guided-tool'))).toBe(true);
    expect([...q(root, 'guided-chat').children].map((c) => c.className)).toEqual(['guided-chat-header', 'guided-chat-main', 'guided-chat-dock']);
    expect([...dock.children]).toEqual([compose, q(root, 'guided-finish-slot')]);
    expect(compose.contains(q(root, 'guided-send'))).toBe(true);
  });

  it('opens a long resumed history at the newest message; the whole history is still drawn (Tim §14.4 B)', async () => {
    const root = document.createElement('div');
    openGuidedChat({ operationId: OP, api: mkApi(), root, isOnline: () => true });
    await flush();
    const main = q(root, 'guided-chat-main');
    expect(main.scrollHeight).toBeGreaterThan(CLIENT);
    expect(atNewest(main)).toBe(true);
    expect(qa(root, 'guided-bubble-assistant').length + qa(root, 'guided-bubble-user').length).toBe(LONG_HISTORY.length + 1);
    // The cards-gone note keeps its place after the history, with the 0.4.3 copy.
    expect(q(root, 'guided-note').textContent).toBe("Cards from earlier in this chat aren't shown again.");
    expect(en.onboarding.guided.cardsGone).toBe("Cards from earlier in this chat aren't shown again.");
  });

  it('a streamed reply and a card scroll the thread to the newest; the app-built card is replaced by a later card with the same label', async () => {
    const root = document.createElement('div');
    let push;
    const resumeTurn = (cb) => new Promise((resolve) => { push = (e) => { cb(e); if (e.event === 'done') resolve(); }; });
    openGuidedChat({ operationId: OP, api: mkApi({ resumeTurn }), root, isOnline: () => true });
    await flush();
    const main = q(root, 'guided-chat-main');
    push({ event: 'tool', data: { name: 'set_farm_settings', status: 'running' } });
    push({ event: 'preview', data: card('gtp_ServerCard0043a') }); // the app's own resume card (function 0.9.0)
    await flush();
    expect(atNewest(main)).toBe(true);
    for (const piece of ['Here are ', 'your feeding ', 'settings. ', 'Press Approve if they look right.']) {
      push({ event: 'delta', data: { text: piece } });
      await flush();
      expect(atNewest(main)).toBe(true);
    }
    push({ event: 'preview', data: card('gtp_ModelCard0043b') }); // the model called again anyway
    push({ event: 'done', data: { turn_index: 41, paused: null } });
    await flush();
    const cards = qa(root, 'guided-preview');
    expect(cards).toHaveLength(2);
    expect(cards.map((c) => c.dataset.state)).toEqual(['replaced', 'open']);
    expect(atNewest(main)).toBe(true);
    // A card arrived, so the cards-gone note from the open is removed (Q-P1 behaviour, unchanged).
    expect(qa(root, 'guided-note').map((n) => n.textContent)).not.toContain(en.onboarding.guided.cardsGone);
  });

  it('a farmer who scrolled up to read is not moved by a new reply; back near the bottom, it follows again (threshold ' + NEAR_NEWEST_PX + 'px)', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const api = mkApi();
    openGuidedChat({ operationId: OP, api, root, isOnline: () => true });
    await flush();
    const main = q(root, 'guided-chat-main');
    main.scrollTop = 100;
    main.dispatchEvent(new Event('scroll'));
    q(root, 'guided-input').value = 'first';
    q(root, 'guided-send').click();
    await flush();
    expect(main.scrollTop).toBe(100);
    expect(q(root, 'guided-bubble-user')).not.toBeNull();
    // Within the threshold of the bottom counts as at the bottom.
    main.scrollTop = main.scrollHeight - CLIENT - (NEAR_NEWEST_PX - 10);
    main.dispatchEvent(new Event('scroll'));
    q(root, 'guided-input').value = 'second';
    q(root, 'guided-send').click();
    await flush();
    expect(atNewest(main)).toBe(true);
    expect(NEAR_NEWEST_PX).toBe(80);
  });

  it('an error note scrolls into view too', async () => {
    const root = document.createElement('div');
    const api = mkApi();
    api.settingsSection = vi.fn(async () => { throw Object.assign(new Error('x'), { code: 'rate-limited' }); });
    const resumeTurn = async (cb) => { cb({ event: 'sections', data: { sections: [{ section: 'feeding', state: 'untouched', columns: [] }] } }); cb({ event: 'done', data: { turn_index: 40, paused: null } }); };
    openGuidedChat({ operationId: OP, api: { ...api, turn: mkApi({ resumeTurn }).turn }, root, isOnline: () => true });
    await flush();
    const main = q(root, 'guided-chat-main');
    const before = qa(root, 'guided-note').length;
    q(root, 'guided-skip').click();
    await flush();
    expect(qa(root, 'guided-note').length).toBe(before + 1);
    expect(atNewest(main)).toBe(true);
  });

  it('CSS: the thread is the scroller, the dock is a fixed-size row below it (not position: fixed), the panel is a flex column and the phone sheet still ends above the bottom nav', () => {
    const css = readMainCssSource();
    const rule = (sel) => { const m = css.match(new RegExp('(^|\\n)' + sel.replace(/[.[\]()"=]/g, '\\$&') + '\\s*\\{([^}]*)\\}')); return m ? m[2] : ''; };
    expect(rule('.guided-chat-main')).toMatch(/overflow-y:\s*auto/);
    expect(rule('.guided-chat-main')).toMatch(/flex:\s*1/);
    expect(rule('.guided-chat-dock')).toMatch(/flex:\s*0 0 auto/);
    expect(rule('.guided-chat-dock')).not.toMatch(/position:\s*(fixed|sticky)/);
    expect(rule('.guided-compose')).not.toMatch(/position:\s*(fixed|sticky)/);
    expect(rule('.setup-chat-panel')).toMatch(/display:\s*flex/);
    expect(rule('.setup-chat-panel')).toMatch(/flex-direction:\s*column/);
    expect(css).toContain('.setup-chat-panel[data-mode="side"] { left: 0; width: auto; max-width: none; bottom: calc(56px + var(--safe-bottom)); border-left: none; }');
  });
});

describe('driver 0.4.3 §15.3: the "still left" list on the Finish setup and Don\'t show this again confirms', () => {
  // A farm with 11 items (no breeding, no dairy): n is the farm's own count, not a fixed 13.
  const ITEMS = ['grazing', 'feeding', 'nutrient_prices', 'season', 'reporting', 'locations', 'groups', 'animal_classes', 'animals', 'feed_types', 'batches'];
  const SETUP = (todo) => ({
    status: 'in_progress', role: 'owner', show_prompt: true, session_active: true, can_finish: true, can_dismiss: true, offer_finish: todo.length === 0,
    progress: { done: ITEMS.length - todo.length, total: ITEMS.length },
    items: ITEMS.map((id) => ({ item_id: id, kind: ['grazing', 'feeding', 'nutrient_prices', 'season', 'reporting'].includes(id) ? 'settings' : 'data', state: todo.includes(id) ? 'todo' : 'answered' })),
  });
  beforeEach(() => { document.body.innerHTML = ''; });

  it('names every item still to do, in checklist order, with the checklist labels, as x of the farm\'s own n', () => {
    const setup = SETUP(['animals', 'feeding', 'batches']);
    expect(openItemIds(setup)).toEqual(['feeding', 'animals', 'batches']);
    const msg = leftConfirmMessage(setup, 'onboarding.guided.dismissConfirmOpen', 'onboarding.guided.dismissConfirm');
    expect(msg).toBe('Stop showing setup on your dashboard and menu? You still have 3 of 11 left: ' + ['feeding', 'animals', 'batches'].map(itemLabel).join(', ') + '. Your progress is kept, and you can open guided setup again any time from Settings.');
    expect(msg).toContain('Feeding and forage, Animals, Feed on hand');
    // Every name, no "and N more", even with ten left.
    const many = SETUP(ITEMS.slice(1));
    expect(leftConfirmMessage(many, 'onboarding.guided.finishConfirmOpen', 'onboarding.guided.finishConfirm')).toContain('You still have 10 of 11 left: ' + ITEMS.slice(1).map(itemLabel).join(', ') + '.');
    // Ids from the server's 409 come back in checklist order too.
    expect(leftConfirmMessage(setup, 'onboarding.guided.finishConfirmOpen', 'onboarding.guided.finishConfirm', ['batches', 'feeding'])).toContain('You still have 2 of 11 left: Feeding and forage, Feed on hand.');
  });

  it('with nothing left the confirms keep today\'s text', () => {
    expect(leftConfirmMessage(SETUP([]), 'onboarding.guided.finishConfirmOpen', 'onboarding.guided.finishConfirm')).toBe(en.onboarding.guided.finishConfirm);
    expect(leftConfirmMessage(SETUP([]), 'onboarding.guided.dismissConfirmOpen', 'onboarding.guided.dismissConfirm')).toBe(en.onboarding.guided.dismissConfirm);
  });

  it('copy is the brief\'s (§15.3); "1 of n" uses the same wording', () => {
    expect(en.onboarding.guided.finishConfirmOpen).toBe('Finish setup? You still have {x} of {n} left: {items}. These will be marked skipped. You can open setup again later from Settings → Guided setup.');
    expect(en.onboarding.guided.dismissConfirmOpen).toBe('Stop showing setup on your dashboard and menu? You still have {x} of {n} left: {items}. Your progress is kept, and you can open guided setup again any time from Settings.');
    expect(leftConfirmMessage(SETUP(['season']), 'onboarding.guided.finishConfirmOpen', 'onboarding.guided.finishConfirm')).toBe('Finish setup? You still have 1 of 11 left: ' + t('onboarding.guided.section.season') + '. These will be marked skipped. You can open setup again later from Settings → Guided setup.');
  });

  it('the Finish setup confirm lists what is left; with none left it shows today\'s text', async () => {
    const api = { setupFinish: vi.fn(async () => ({})) };
    const box = renderFinishControl({ api, operationId: OP, setup: SETUP(['groups', 'grazing']) });
    document.body.appendChild(box);
    q(box, 'setup-finish').click();
    await flush();
    expect(q(box, 'guided-confirm-text').textContent).toBe('Finish setup? You still have 2 of 11 left: ' + [itemLabel('grazing'), itemLabel('groups')].join(', ') + '. These will be marked skipped. You can open setup again later from Settings → Guided setup.');
    const done = renderFinishControl({ api, operationId: OP, setup: SETUP([]) });
    document.body.appendChild(done);
    q(done, 'setup-finish').click();
    await flush();
    expect(q(done, 'guided-confirm-text').textContent).toBe(en.onboarding.guided.finishConfirm);
  });

  it('the dashboard card\'s Don\'t show this again confirm lists what is left; with none left it shows today\'s text', async () => {
    for (const [todo, expected] of [
      [['reporting', 'locations'], 'Stop showing setup on your dashboard and menu? You still have 2 of 11 left: ' + [itemLabel('reporting'), itemLabel('locations')].join(', ') + '. Your progress is kept, and you can open guided setup again any time from Settings.'],
      [[], en.onboarding.guided.dismissConfirm],
    ]) {
      document.body.innerHTML = '';
      const api = { setup: vi.fn(async () => SETUP(todo)), setupDismiss: vi.fn(async () => ({})) };
      const slot = renderSetupCard(OP, { api, released: 66, isOnline: () => true });
      document.body.appendChild(slot);
      await flush();
      q(slot, 'setup-card-dismiss').click();
      await flush();
      expect(q(slot, 'guided-confirm-text').textContent).toBe(expected);
    }
  });
});
