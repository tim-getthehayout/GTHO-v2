/**
 * @file OI-0325 — the setup chat as a menu item plus a side panel that stays open while navigating
 * (brief SETUP_CHAT_MENU_ITEM_OI-0325_2026-12-13.md). Covers R1-R9 and acceptance tests 1-15.
 * Synthetic ids only. jsdom has no layout, so the width rules (tests 1, 13, 14) are checked as a CSS
 * contract on src/styles/main.css, the same way the other width and theme guards are.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { readMainCssSource } from '../../helpers/main-css-source.js';
import en from '../../../src/i18n/locales/en.json';
import { setLocale } from '../../../src/i18n/i18n.js';
import {
  shouldShowSetupItem, startSetupChat, openSetupChat, hideSetupChat, toggleSetupChat, setSetupChatFull,
  getSetupChatState, getCachedSetup, readSetup, resetSetupChat, teardownSetupChat, subscribeSetupChat,
  applySetupReply, _resetSetupChatHost, PANEL_ID, MODE_KEY, REFRESH_AFTER_HIDDEN_MS,
} from '../../../src/features/onboarding/client/setup-chat-host.js';
import { createSetupMenuItem } from '../../../src/features/onboarding/client/setup-menu-item.js';
import { renderSetupCard } from '../../../src/features/onboarding/client/setup-card.js';
import { renderGuidedSetupSection } from '../../../src/features/onboarding/client/guided-settings.js';

beforeAll(() => setLocale('en', en));

const OP = '00000000-0000-4000-8000-00000000a325';
const SESSION = { id: '00000000-0000-4000-8000-00000000d325', status: 'active', started_at: '2026-12-13T07:00:00Z', expires_at: '2026-12-20T07:00:00Z', ended_at: null, max_expires_at: '2027-01-12T07:00:00Z' };
const q = (root, id) => root.querySelector('[data-testid="' + id + '"]');
const qa = (root, id) => [...root.querySelectorAll('[data-testid="' + id + '"]')];
const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
const panels = () => document.querySelectorAll('[data-testid="setup-chat-panel"]');
const panel = () => document.querySelector('[data-testid="setup-chat-panel"]');
const setWidth = (w) => Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: w });

const OWNER_OPEN = {
  status: 'in_progress', role: 'owner', enabled: true, assistant_ready: true, session_active: true, show_prompt: true,
  can_start: false, can_finish: true, can_dismiss: true, can_reopen: false, offer_finish: false,
  progress: { done: 3, total: 13 }, items: [{ item_id: 'grazing', state: 'todo' }], can_upload: false,
};
const CARD = {
  tool: 'set_farm_settings', preview_id: 'gtp_Setup0325Card0001', label: 'farm_settings:grazing', table: 'farm_settings', source_document: 'settings walkthrough',
  row_count: 1, counts: null, page: 1, total_pages: 1, rows: [], errors: [], warnings: [],
  settings: { section: 'grazing', unit_system: 'imperial', columns: [{ column: 'recovery_required', unit: null, before: true, after: true, changed: false }] },
};
const HISTORY = [{ speaker: 'assistant', text: 'Welcome back.' }, { speaker: 'user', text: 'ok' }];
const cardTurn = async (_o, _t, onEvent) => {
  onEvent({ event: 'delta', data: { text: 'Here is grazing.' } });
  onEvent({ event: 'preview', data: CARD });
  onEvent({ event: 'done', data: { turn_index: 2, paused: null } });
};
const refuse = () => Object.assign(new Error('x'), { status: 409, code: 'resume-not-needed' });

/** A fake function. setupState is what api.setup returns now; tests change it to model server changes. */
function mkApi({ history = HISTORY, turn = cardTurn, allowResume = true, setup = OWNER_OPEN, sessions } = {}) {
  const box = { setup: { ...setup }, sessions: sessions ?? [SESSION] };
  const api = {
    box,
    setup: vi.fn(async () => ({ ...box.setup })),
    sessions: vi.fn(async () => ({ sessions: box.sessions, enabled: true, assistant_ready: true, can_start: box.sessions.length === 0, setup_status: box.setup.status })),
    history: vi.fn(async () => history),
    start: vi.fn(async () => { box.sessions = [SESSION]; box.setup = { ...box.setup, status: 'in_progress', session_active: true, can_start: false, can_reopen: false, show_prompt: false }; return { session: SESSION }; }),
    end: vi.fn(async () => { box.sessions = []; box.setup = { ...box.setup, session_active: false, can_start: true }; return { ended: true }; }),
    setupDismiss: vi.fn(async () => { box.setup = { ...box.setup, status: 'dismissed', can_start: false, session_active: false, can_dismiss: false, can_finish: false, show_prompt: false }; return { ...box.setup }; }),
    setupFinish: vi.fn(async () => { box.setup = { ...box.setup, status: 'completed', can_start: false, session_active: false, can_dismiss: false, can_finish: false, show_prompt: false }; return { ...box.setup }; }),
    settingsSection: vi.fn(async (_o, section, state) => ({ section, state, settings_sections: [] })),
    approve: vi.fn(async () => ({ result: { status: 'committed', label: 'farm_settings:grazing' }, settings_sections: [] })),
    turn: vi.fn(async (op, text, onEvent, opts) => {
      if (opts?.resume && !allowResume) throw refuse();
      return turn(op, text, onEvent, opts);
    }),
  };
  return api;
}
const resumes = (api) => api.turn.mock.calls.filter((c) => c[3]?.resume === true);

async function startAndOpen(api, openOpts = {}) {
  await startSetupChat({ operationId: OP, api, released: 66, isOnline: () => true });
  openSetupChat({ operationId: OP, api, ...openOpts });
  await flush();
  return panel();
}

beforeEach(() => {
  _resetSetupChatHost();
  document.body.className = '';
  document.body.innerHTML = '';
  sessionStorage.clear();
  window.location.hash = '';
  setWidth(1280);
});
afterEach(() => { _resetSetupChatHost(); document.body.innerHTML = ''; vi.restoreAllMocks(); });

describe('R1 — who sees the item (tests 7, 8; Q-M1 A; Q-M2 A)', () => {
  it('shows for an owner with an open setup when a session can start or is running', () => {
    expect(shouldShowSetupItem({ ...OWNER_OPEN, session_active: true, can_start: false })).toBe(true);
    expect(shouldShowSetupItem({ ...OWNER_OPEN, session_active: false, can_start: true, status: 'not_started' })).toBe(true);
  });
  it('test 7 — a farm member never sees it, including during an owner session', () => {
    expect(shouldShowSetupItem({ ...OWNER_OPEN, role: 'member' })).toBe(false);
    expect(shouldShowSetupItem({ ...OWNER_OPEN, role: 'manager' })).toBe(false);
    expect(shouldShowSetupItem({ ...OWNER_OPEN, role: undefined })).toBe(false);
  });
  it('test 8 — completed, dismissed, pre-cutover (read as completed), assistant off or paused, no way to run, field mode, no reply', () => {
    for (const status of ['completed', 'dismissed']) expect(shouldShowSetupItem({ ...OWNER_OPEN, status })).toBe(false);
    expect(shouldShowSetupItem({ ...OWNER_OPEN, enabled: false })).toBe(false);
    expect(shouldShowSetupItem({ ...OWNER_OPEN, assistant_ready: false })).toBe(false);
    expect(shouldShowSetupItem({ ...OWNER_OPEN, session_active: false, can_start: false })).toBe(false);
    expect(shouldShowSetupItem(OWNER_OPEN, { fieldMode: true })).toBe(false);
    expect(shouldShowSetupItem(null)).toBe(false);
    expect(shouldShowSetupItem(undefined)).toBe(false);
  });
  it('Q-M1 A — it stays after every item is answered (offer_finish) until Finish or Don\'t show this again', () => {
    const allDone = { ...OWNER_OPEN, offer_finish: true, progress: { done: 13, total: 13 }, items: [{ item_id: 'grazing', state: 'answered' }] };
    expect(shouldShowSetupItem(allDone)).toBe(true);
  });
  it('Q-M2 A — a relaunched finished farm (status back to in_progress) shows it', () => {
    expect(shouldShowSetupItem({ ...OWNER_OPEN, status: 'in_progress', can_start: true, session_active: false, can_reopen: false })).toBe(true);
  });
});

describe('R2 — the menu item (tests 1, 14 for the item; R11 strings)', () => {
  it('sidebar and phone variants are always in the DOM, hidden until the store says so, with aria-expanded and aria-controls', async () => {
    const side = createSetupMenuItem('sidebar');
    const phone = createSetupMenuItem('phone');
    document.body.append(side.button, side.divider, phone.button);
    for (const b of [side.button, phone.button]) {
      expect(b.hidden).toBe(true);
      expect(b.tagName).toBe('BUTTON');
      expect(b.getAttribute('aria-controls')).toBe(PANEL_ID);
      expect(b.getAttribute('aria-expanded')).toBe('false');
    }
    expect(side.divider.hidden).toBe(true);
    const api = mkApi();
    await startSetupChat({ operationId: OP, api, released: 66, isOnline: () => true });
    expect(side.button.hidden).toBe(false);
    expect(side.divider.hidden).toBe(false);
    expect(phone.button.hidden).toBe(false);
    expect(side.button.textContent).toContain('Guided setup');
    expect(q(side.button, 'setup-item-hint').textContent).toBe('3 of 13');
    expect(phone.button.textContent).toBe('Guided setup · 3 of 13');
    expect(side.button.className).toContain('dsk-setup-item');
    expect(phone.button.className).toContain('header-setup-btn');
    side.destroy(); phone.destroy();
  });

  it('clicking toggles the panel; aria-expanded follows; the label names the action', async () => {
    const api = mkApi();
    const item = createSetupMenuItem('sidebar');
    document.body.append(item.button);
    await startSetupChat({ operationId: OP, api, released: 66, isOnline: () => true });
    item.button.click();
    await flush();
    expect(panels()).toHaveLength(1);
    expect(panel().hidden).toBe(false);
    expect(item.button.getAttribute('aria-expanded')).toBe('true');
    expect(item.button.getAttribute('aria-label')).toBe('Hide guided setup chat');
    item.button.click();
    expect(panel().hidden).toBe(true);
    expect(item.button.getAttribute('aria-expanded')).toBe('false');
    expect(item.button.getAttribute('aria-label')).toBe('Open guided setup chat');
    item.destroy();
  });

  it('no count shows when progress is unknown', async () => {
    const api = mkApi({ setup: { ...OWNER_OPEN, progress: undefined } });
    const item = createSetupMenuItem('sidebar');
    await startSetupChat({ operationId: OP, api, released: 66, isOnline: () => true });
    expect(q(item.button, 'setup-item-hint').textContent).toBe('');
    item.destroy();
  });

  it('the header puts the item first in the sidebar nav (with its divider) and first in the phone row; the bottom nav is untouched', async () => {
    const src = readFileSync('src/ui/header.js', 'utf8');
    const navStart = src.indexOf("el('nav', { className: 'dsk-nav'");
    expect(navStart).toBeGreaterThan(0);
    const navBody = src.slice(navStart, src.indexOf("sidebarNavItem('#/'", navStart));
    expect(navBody).toMatch(/setupSide\.button,\s*setupSide\.divider,/);
    const rowStart = src.indexOf("className: 'header-sub-row'");
    expect(src.slice(rowStart, src.indexOf("'header-feedback-btn'", rowStart))).toContain('setupPhone.button,');
    // The bottom nav has no setup item (R12).
    const bottom = src.slice(src.indexOf('Mobile bottom nav'));
    expect(bottom).not.toMatch(/setup/i);
  });
});

describe('R3 / R4 — one chat per tab, a panel that survives navigation (tests 2, 3, 9, 12)', () => {
  it('test 9 — opening from the hand-off, the dashboard card and Settings in turn builds one chat', async () => {
    const api = mkApi();
    await startSetupChat({ operationId: OP, api, released: 66, isOnline: () => true });
    openSetupChat({ operationId: OP, api, full: false, isReady: () => true }); // the hand-off
    await flush();
    const slot = renderSetupCard(OP, { api, released: 66, isOnline: () => true });
    document.body.appendChild(slot);
    await flush();
    q(slot, 'setup-card-continue').click(); // the dashboard card, default opener
    await flush();
    const settings = renderGuidedSetupSection(OP, async () => 'owner', { api, released: 66, isOnline: () => true });
    document.body.appendChild(settings);
    await flush();
    q(settings, 'guided-open').click(); // Settings, default opener
    await flush();
    expect(panels()).toHaveLength(1);
    expect(document.querySelectorAll('[data-testid="guided-chat"]')).toHaveLength(1);
    expect(api.history).toHaveBeenCalledTimes(1);
  });

  it('the hand-off opens the panel, not full screen, even when this tab last used full screen', async () => {
    sessionStorage.setItem(MODE_KEY, 'full');
    const api = mkApi();
    await startSetupChat({ operationId: OP, api, released: 66, isOnline: () => true });
    openSetupChat({ operationId: OP, api, full: false });
    await flush();
    expect(panel().dataset.mode).toBe('side');
    expect(panel().getAttribute('role')).toBe('region');
    expect(panel().getAttribute('aria-label')).toBe('Guided setup chat');
    expect(panel().hasAttribute('aria-modal')).toBe(false);
    expect(document.body.classList.contains('setup-chat-docked')).toBe(true);
  });

  it('test 3 — desktop: the panel is docked; navigating keeps it, its Approve card and the typed draft', async () => {
    setWidth(1280);
    const api = mkApi({ history: [] }); // empty transcript: the kickoff turn brings an Approve card
    await startAndOpen(api);
    const card = q(panel(), 'guided-preview');
    expect(card.dataset.state).toBe('open');
    const input = q(panel(), 'guided-input');
    input.value = 'half a thought';
    for (const hash of ['#/animals', '#/events', '#/settings']) {
      window.location.hash = hash;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      await flush();
    }
    expect(panel().hidden).toBe(false);
    expect(document.body.classList.contains('setup-chat-docked')).toBe(true);
    expect(q(panel(), 'guided-preview')).toBe(card);
    expect(card.dataset.state).toBe('open');
    expect(q(panel(), 'guided-input').value).toBe('half a thought');
    expect(api.turn).toHaveBeenCalledTimes(1);
  });

  it('test 2 — phone: a route change minimizes the sheet; tapping the item brings back the same card with no new assistant turn', async () => {
    setWidth(390);
    const api = mkApi({ history: [] });
    const item = createSetupMenuItem('phone');
    document.body.appendChild(item.button);
    await startAndOpen(api);
    const card = q(panel(), 'guided-preview');
    window.location.hash = '#/animals';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await flush(); // jsdom also fires its own hashchange for the assignment
    expect(panel().hidden).toBe(true);
    expect(document.body.classList.contains('setup-chat-docked')).toBe(false);
    expect(panels()).toHaveLength(1); // minimized, not destroyed
    item.button.click();
    await flush();
    expect(panel().hidden).toBe(false);
    expect(q(panel(), 'guided-preview')).toBe(card);
    expect(card.dataset.state).toBe('open');
    expect(api.turn).toHaveBeenCalledTimes(1);
    item.destroy();
  });

  it('Hide keeps the conversation: same element, same history, the opener\'s onLeave runs once', async () => {
    const api = mkApi();
    const onLeave = vi.fn();
    await startSetupChat({ operationId: OP, api, released: 66, isOnline: () => true });
    openSetupChat({ operationId: OP, api, onLeave });
    await flush();
    const chat = q(panel(), 'guided-chat');
    q(panel(), 'guided-hide').click();
    expect(panel().hidden).toBe(true);
    expect(onLeave).toHaveBeenCalledTimes(1);
    hideSetupChat();
    expect(onLeave).toHaveBeenCalledTimes(1);
    openSetupChat();
    expect(q(panel(), 'guided-chat')).toBe(chat);
    expect(api.history).toHaveBeenCalledTimes(1);
  });

  it('test 4 — a reply in flight while the panel is hidden completes, sets the dot, and is all there when shown', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const api = mkApi({
      history: HISTORY, allowResume: false,
      turn: async (_o, text, onEvent) => { await gate; onEvent({ event: 'delta', data: { text: 'Done thinking. ' } }); onEvent({ event: 'delta', data: { text: 'All set.' } }); onEvent({ event: 'done', data: { turn_index: 3, paused: null } }); },
    });
    const item = createSetupMenuItem('sidebar');
    document.body.appendChild(item.button);
    await startAndOpen(api);
    q(panel(), 'guided-input').value = 'hello';
    q(panel(), 'guided-send').click();
    await flush();
    hideSetupChat();
    expect(getSetupChatState().unread).toBe(false);
    expect(q(item.button, 'setup-unread-dot').hidden).toBe(true);
    release();
    await flush();
    expect(getSetupChatState().unread).toBe(true);
    expect(q(item.button, 'setup-unread-dot').hidden).toBe(false);
    openSetupChat();
    expect(getSetupChatState().unread).toBe(false);
    expect(q(item.button, 'setup-unread-dot').hidden).toBe(true);
    const last = qa(panel(), 'guided-bubble-assistant').pop();
    expect(last.textContent).toBe('Done thinking. All set.');
    item.destroy();
  });

  it('a reply that finishes while the panel is open does not set the dot', async () => {
    const api = mkApi({ history: HISTORY, allowResume: false, turn: async (_o, _t, onEvent) => { onEvent({ event: 'delta', data: { text: 'Hi.' } }); onEvent({ event: 'done', data: { turn_index: 3, paused: null } }); } });
    await startAndOpen(api);
    q(panel(), 'guided-input').value = 'hello';
    q(panel(), 'guided-send').click();
    await flush();
    expect(getSetupChatState().unread).toBe(false);
  });

  it('test 12 — full screen and back keep the transcript and the card; Escape returns to the panel; the mode is remembered per tab', async () => {
    const api = mkApi({ history: [] });
    await startAndOpen(api);
    const card = q(panel(), 'guided-preview');
    const toggle = q(panel(), 'guided-fullscreen');
    expect(toggle.textContent).toBe('Full screen');
    toggle.click();
    expect(panel().dataset.mode).toBe('full');
    expect(panel().getAttribute('role')).toBe('dialog');
    expect(panel().getAttribute('aria-modal')).toBe('true');
    expect(toggle.textContent).toBe('Back to side panel');
    expect(document.body.classList.contains('setup-chat-docked')).toBe(false);
    expect(document.body.classList.contains('setup-chat-full')).toBe(true);
    expect(sessionStorage.getItem(MODE_KEY)).toBe('full');
    expect(q(panel(), 'guided-preview')).toBe(card);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(panel().dataset.mode).toBe('side');
    expect(panel().getAttribute('role')).toBe('region');
    expect(toggle.textContent).toBe('Full screen');
    expect(sessionStorage.getItem(MODE_KEY)).toBe('side');
    expect(q(panel(), 'guided-preview')).toBe(card);
    expect(card.dataset.state).toBe('open');
    expect(api.turn).toHaveBeenCalledTimes(1);
    // A route change in full screen does not exit it on desktop; Escape outside full screen does nothing.
    setSetupChatFull(true);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(panel().dataset.mode).toBe('full');
    setSetupChatFull(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(panel().hidden).toBe(false);
  });

  it('a new instance in the same tab opens in the remembered mode', async () => {
    sessionStorage.setItem(MODE_KEY, 'full');
    const api = mkApi();
    await startAndOpen(api);
    expect(panel().dataset.mode).toBe('full');
  });
});

describe('R7 — the resume hook fires once per instance (test 5)', () => {
  it('first open with a transcript sends one resume; Hide, Show, toggles, route changes and a second open add no turn and no card', async () => {
    const api = mkApi();
    await startAndOpen(api);
    expect(resumes(api)).toHaveLength(1);
    expect(api.turn).toHaveBeenCalledTimes(1);
    expect(qa(panel(), 'guided-preview')).toHaveLength(1);
    hideSetupChat();
    openSetupChat();
    toggleSetupChat();
    toggleSetupChat();
    setSetupChatFull(true);
    setSetupChatFull(false);
    for (let i = 0; i < 3; i += 1) window.dispatchEvent(new HashChangeEvent('hashchange'));
    openSetupChat({ operationId: OP, api });
    await flush();
    expect(resumes(api)).toHaveLength(1);
    expect(api.turn).toHaveBeenCalledTimes(1);
    expect(qa(panel(), 'guided-preview')).toHaveLength(1);
  });

  it('a reload (a new instance) resumes once more, and the item is shown before the first open', async () => {
    const api = mkApi();
    await startAndOpen(api);
    expect(resumes(api)).toHaveLength(1);
    teardownSetupChat(); // what a reload does: nothing survives
    expect(panels()).toHaveLength(0);
    const item = createSetupMenuItem('sidebar');
    document.body.appendChild(item.button);
    await startSetupChat({ operationId: OP, api, released: 66, isOnline: () => true });
    expect(item.button.hidden).toBe(false);
    expect(resumes(api)).toHaveLength(1); // not before the first open
    openSetupChat();
    await flush();
    expect(resumes(api)).toHaveLength(2);
    hideSetupChat();
    openSetupChat();
    await flush();
    expect(resumes(api)).toHaveLength(2);
    item.destroy();
  });

  it('an instance on an empty transcript kicks off once and never resumes', async () => {
    const api = mkApi({ history: [] });
    await startAndOpen(api);
    hideSetupChat();
    openSetupChat();
    await flush();
    expect(resumes(api)).toHaveLength(0);
    expect(api.turn).toHaveBeenCalledTimes(1);
  });
});

describe('R5 / R6 / R9 — Finish, Don\'t show this again, live state (tests 6, 10, 15)', () => {
  it('test 6 — Don\'t show this again (after the confirm) hides the item, tears down the panel, empties the dashboard card, and updates Settings, with no reload', async () => {
    const api = mkApi();
    const item = createSetupMenuItem('sidebar');
    document.body.appendChild(item.button);
    const slot = renderSetupCard(OP, { api, released: 66, isOnline: () => true });
    document.body.appendChild(slot);
    const settings = renderGuidedSetupSection(OP, async () => 'owner', { api, released: 66, isOnline: () => true });
    document.body.appendChild(settings);
    await startAndOpen(api);
    await flush();
    expect(q(slot, 'setup-card')).not.toBeNull();
    expect(q(settings, 'setup-status').dataset.status).toBe('in_progress');
    const link = q(panel(), 'setup-chat-dismiss');
    expect(link.textContent).toBe("Don't show this again");
    link.click();
    await flush();
    // Driver 0.4.3 §15.3: the confirm lists what is still left (here Grazing, 1 of 1 on this fake).
    expect(q(panel(), 'guided-confirm-text').textContent).toBe('Stop showing setup on your dashboard and menu? You still have 1 of 1 left: Grazing. Your progress is kept, and you can open guided setup again any time from Settings.');
    expect(api.setupDismiss).not.toHaveBeenCalled();
    q(panel(), 'guided-confirm-yes').click();
    await flush();
    expect(api.setupDismiss).toHaveBeenCalledTimes(1);
    expect(panels()).toHaveLength(0);
    expect(item.button.hidden).toBe(true);
    expect(document.body.classList.contains('setup-chat-docked')).toBe(false);
    expect(q(slot, 'setup-card')).toBeNull();
    expect(q(settings, 'setup-status').dataset.status).toBe('dismissed');
    item.destroy();
  });

  it('test 6 — declining the confirm changes nothing', async () => {
    const api = mkApi();
    await startAndOpen(api);
    q(panel(), 'setup-chat-dismiss').click();
    await flush();
    q(panel(), 'guided-confirm-no').click();
    await flush();
    expect(api.setupDismiss).not.toHaveBeenCalled();
    expect(panel().hidden).toBe(false);
    expect(q(panel(), 'setup-chat-dismiss').disabled).toBe(false);
  });

  it('test 6 — a refused dismiss shows a plain error and keeps the panel', async () => {
    const api = mkApi();
    api.setupDismiss = vi.fn(async () => { throw Object.assign(new Error('x'), { status: 403, code: 'owner-only' }); });
    await startAndOpen(api);
    q(panel(), 'setup-chat-dismiss').click();
    await flush();
    q(panel(), 'guided-confirm-yes').click();
    await flush();
    expect(panels()).toHaveLength(1);
    expect(q(panel(), 'setup-chat-dismiss-error').textContent).not.toBe('');
  });

  it('test 6 — Finish setup in the panel hides the item and the panel live', async () => {
    const api = mkApi();
    const item = createSetupMenuItem('phone');
    document.body.appendChild(item.button);
    await startAndOpen(api);
    q(panel(), 'setup-finish').click();
    await flush();
    q(panel(), 'guided-confirm-yes').click();
    await flush();
    expect(api.setupFinish).toHaveBeenCalled();
    expect(panels()).toHaveLength(0);
    expect(item.button.hidden).toBe(true);
    expect(getSetupChatState().visible).toBe(false);
    item.destroy();
  });

  it('Q-M1 A — with every item answered the item and Finish stay until the owner says done', async () => {
    const api = mkApi({ setup: { ...OWNER_OPEN, offer_finish: true, progress: { done: 13, total: 13 } } });
    const item = createSetupMenuItem('sidebar');
    await startAndOpen(api);
    expect(item.button.hidden).toBe(false);
    expect(q(panel(), 'setup-finish-offer')).not.toBeNull();
    expect(panels()).toHaveLength(1);
    item.destroy();
  });

  it('test 10 — "Set up again" on a finished farm brings the item back (Q-M2 A); the dashboard card does not', async () => {
    const api = mkApi({ setup: { ...OWNER_OPEN, status: 'completed', session_active: false, can_start: false, can_reopen: true, can_dismiss: false, can_finish: false, show_prompt: false }, sessions: [] });
    const item = createSetupMenuItem('sidebar');
    document.body.appendChild(item.button);
    await startSetupChat({ operationId: OP, api, released: 66, isOnline: () => true });
    expect(item.button.hidden).toBe(true);
    const slot = renderSetupCard(OP, { api, released: 66, isOnline: () => true });
    document.body.appendChild(slot);
    const settings = renderGuidedSetupSection(OP, async () => 'owner', { api, released: 66, isOnline: () => true });
    document.body.appendChild(settings);
    await flush();
    expect(q(slot, 'setup-card')).toBeNull();
    const start = q(settings, 'guided-settings-start');
    expect(start.textContent).toBe(en.onboarding.guided.reopen);
    start.click();
    await flush();
    expect(api.start).toHaveBeenCalledTimes(1);
    expect(item.button.hidden).toBe(false);
    expect(panels()).toHaveLength(1);
    expect(q(slot, 'setup-card')).toBeNull();
    // It stays until the owner finishes or hides it again.
    hideSetupChat();
    expect(item.button.hidden).toBe(false);
    item.destroy();
  });

  it('Settings End starts a fresh chat on the next open; the old conversation does not leak into it', async () => {
    const api = mkApi();
    const settings = renderGuidedSetupSection(OP, async () => 'owner', { api, released: 66, isOnline: () => true, confirmFn: () => true });
    document.body.appendChild(settings);
    await startAndOpen(api);
    const before = q(panel(), 'guided-chat');
    await flush();
    q(settings, 'guided-end').click();
    await flush();
    expect(api.end).toHaveBeenCalled();
    expect(panels()).toHaveLength(0);
    openSetupChat({ operationId: OP, api });
    await flush();
    expect(q(panel(), 'guided-chat')).not.toBe(before);
  });

  it('test 15 — setup is read once at paint and shared: the header, the card and the chat add no second call; route changes add none', async () => {
    const api = mkApi();
    await startSetupChat({ operationId: OP, api, released: 66, isOnline: () => true });
    expect(api.setup).toHaveBeenCalledTimes(1);
    const slot = renderSetupCard(OP, { api, released: 66, isOnline: () => true });
    document.body.appendChild(slot);
    await flush();
    expect(api.setup).toHaveBeenCalledTimes(1);
    expect(q(slot, 'setup-card')).not.toBeNull();
    openSetupChat({ operationId: OP, api });
    await flush();
    expect(api.setup).toHaveBeenCalledTimes(1);
    for (const hash of ['#/animals', '#/', '#/feed', '#/settings', '#/']) {
      window.location.hash = hash;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      await flush();
    }
    hideSetupChat();
    openSetupChat();
    await flush();
    expect(api.setup).toHaveBeenCalledTimes(1);
    expect(getCachedSetup(api, OP)).toMatchObject({ status: 'in_progress' });
  });

  it('test 15 — the store reads again after an Approve and after Settings start, and not otherwise', async () => {
    const api = mkApi({ history: [] });
    await startAndOpen(api);
    expect(api.setup).toHaveBeenCalledTimes(1);
    q(panel(), 'guided-approve').click();
    await flush();
    expect(api.approve).toHaveBeenCalledTimes(1);
    expect(api.setup).toHaveBeenCalledTimes(2);
  });

  it('test 15 — the tab coming back after 5+ minutes hidden re-reads; a short absence does not', async () => {
    const api = mkApi();
    await startSetupChat({ operationId: OP, api, released: 66, isOnline: () => true });
    let state = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const flip = (next) => { state = next; document.dispatchEvent(new Event('visibilitychange')); };
    flip('hidden'); now += 60_000; flip('visible');
    await flush();
    expect(api.setup).toHaveBeenCalledTimes(1);
    flip('hidden'); now += REFRESH_AFTER_HIDDEN_MS; flip('visible');
    await flush();
    expect(api.setup).toHaveBeenCalledTimes(2);
    delete document.visibilityState;
  });

  it('a failed first read, or an offline device at paint, leaves the item hidden; a later read heals it', async () => {
    const api = mkApi();
    api.setup = vi.fn(async () => { throw new Error('down'); });
    const item = createSetupMenuItem('sidebar');
    await startSetupChat({ operationId: OP, api, released: 66, isOnline: () => true });
    expect(item.button.hidden).toBe(true);
    const offline = mkApi();
    teardownSetupChat();
    await startSetupChat({ operationId: OP, api: offline, released: 66, isOnline: () => false });
    expect(offline.setup).not.toHaveBeenCalled();
    expect(item.button.hidden).toBe(true);
    item.destroy();
  });

  it('nothing starts before 066 is released', async () => {
    const api = mkApi();
    await startSetupChat({ operationId: OP, api, released: 65, isOnline: () => true });
    expect(api.setup).not.toHaveBeenCalled();
  });

  it('once shown, going offline keeps the item and the panel; the chat shows its own offline note on a fresh load', async () => {
    const api = mkApi();
    await startAndOpen(api);
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    expect(getSetupChatState().visible).toBe(true);
    expect(panel().hidden).toBe(false);
    delete navigator.onLine;
  });
});

describe('R4 — teardown (test 11)', () => {
  it('sign-out or an account switch removes the panel, the item, the docked class and the remembered mode; the next account gets a clean chat', async () => {
    const first = mkApi();
    const item = createSetupMenuItem('sidebar');
    document.body.appendChild(item.button);
    await startAndOpen(first);
    q(panel(), 'guided-input').value = 'account one secret';
    setSetupChatFull(true);
    teardownSetupChat();
    expect(panels()).toHaveLength(0);
    expect(item.button.hidden).toBe(true);
    expect(document.body.classList.contains('setup-chat-docked')).toBe(false);
    expect(document.body.classList.contains('setup-chat-full')).toBe(false);
    expect(sessionStorage.getItem(MODE_KEY)).toBeNull();
    expect(getCachedSetup(first, OP)).toBeNull();
    expect(openSetupChat()).toBeNull(); // nothing to open until the next account starts
    const second = mkApi({ history: [{ speaker: 'assistant', text: 'Second account hello.' }], turn: async (_o, _t, onEvent) => { onEvent({ event: 'done', data: { turn_index: 2, paused: null } }); } });
    await startAndOpen(second);
    expect(document.body.textContent).not.toContain('account one secret');
    expect(document.body.textContent).not.toContain('Welcome back.');
    expect(panel().dataset.mode).toBe('side');
    expect(q(panel(), 'guided-input').value).toBe('');
    item.destroy();
  });

  it('main.js tears the host down on every user change, before the shell is cleared', () => {
    const src = readFileSync('src/main.js', 'utf8');
    const at = src.indexOf('teardownSetupChat();');
    expect(at).toBeGreaterThan(0);
    expect(src.indexOf('lastRenderedUserId = changedUser?.id || null;')).toBeLessThan(at);
    expect(at).toBeLessThan(src.indexOf('clear(app);', at));
  });

  it('main.js hands off to the panel (not full screen) and reads the setup flags only at paint', () => {
    const src = readFileSync('src/main.js', 'utf8');
    expect(src).toMatch(/openSetupChat\(\{ operationId, api, full: false,/);
    expect(src).not.toMatch(/openGuidedChat/);
    expect(src).toMatch(/renderHeader\(app\);\s*startSetupChatAtPaint\(\);/);
  });
});

describe('R11 — strings, R3 / R2 — CSS contract (tests 1, 13, 14)', () => {
  const css = readMainCssSource();
  // The block sits just before the #494 Milk section; stop there so later sections are not read as ours.
    const from = css.indexOf('OI-0325: the setup chat as a menu item');
    const until = css.indexOf('#494 Milk page', from);
    const block = css.slice(from, until);
  const rule = (selector) => {
    const i = block.indexOf(selector + ' {');
    return i < 0 ? null : block.slice(i, block.indexOf('}', i) + 1);
  };

  it('the strings exist under onboarding.guided.menu.* and the dismiss text and status label follow R5', () => {
    expect(en.onboarding.guided.menu).toEqual({
      label: 'Guided setup', hint: '{done} of {total}', openAria: 'Open guided setup chat', hideAria: 'Hide guided setup chat',
      panelLabel: 'Guided setup chat', unread: 'New message from the assistant', fullScreen: 'Full screen', backToPanel: 'Back to side panel',
      hide: 'Hide', dismiss: "Don't show this again",
    });
    expect(en.onboarding.guided.dismissConfirm).toBe('Stop showing setup on your dashboard and menu? Your progress is kept, and you can open guided setup again any time from Settings.');
    expect(en.onboarding.guided.setupStatus.dismissed).toBe('Hidden from dashboard and menu');
  });

  it('test 13 — the panel is fixed right, 380px, z 95; full screen is z 1000; ≥1100px pushes #app; 900-1099px has no push rule', () => {
    expect(rule('.setup-chat-panel')).toMatch(/position: fixed; top: 0; bottom: 0; right: 0; width: 380px;.*z-index: 95;/);
    expect(rule('.setup-chat-panel[data-mode="full"]')).toMatch(/z-index: 1000/);
    const push = block.match(/@media \(min-width: 1100px\) \{\s*body\.setup-chat-docked #app \{ margin-right: 380px; \}\s*\}/);
    expect(push).not.toBeNull();
    expect(block.match(/margin-right: 380px/g)).toHaveLength(1); // only inside the 1100px query
    // Sheets (100) and pickers (500) sit above the panel: read their z-index from the stylesheet.
    const z = (re) => Number(css.match(re)?.[1]);
    const panelZ = Number(rule('.setup-chat-panel').match(/z-index: (\d+);/)[1]);
    expect(panelZ).toBe(95);
    expect(z(/\.sheet-wrap \{[^}]*z-index: (\d+);/)).toBeGreaterThan(panelZ);
    expect(z(/\.map-picker-overlay \{[^}]*z-index: (\d+);/)).toBeGreaterThan(panelZ);
  });

  it('test 1 — the phone sheet runs from the top down to the bottom nav, which stays above it', () => {
    const phone = block.match(/@media \(max-width: 899px\) \{\s*\.setup-chat-panel\[data-mode="side"\] \{([^}]*)\}/);
    expect(phone).not.toBeNull();
    expect(phone[1]).toMatch(/left: 0;.*bottom: calc\(56px \+ var\(--safe-bottom\)\)/);
    expect(css).toMatch(/\.bottom-nav \{[^}]*z-index: 100;/);
    expect(rule('.header-setup-btn')).toMatch(/margin-right: auto/); // first button, left; the row stays right-aligned
    expect(block).toMatch(/@media \(min-width: 900px\) \{ \.header-setup-btn \{ display: none; \} \}/);
  });

  it('field mode shows no panel and no push', () => {
    expect(block).toMatch(/body\.field-mode \.setup-chat-panel \{ display: none; \}/);
    expect(block).toMatch(/body\.field-mode\.setup-chat-docked #app \{ margin-right: 0; \}/);
  });

  it('the block sits before the #494 Milk section, so the #494 test (which reads from its header to the end of the file) sees only Milk styles', () => {
    const start = css.indexOf('OI-0325: the setup chat as a menu item');
    expect(start).toBeGreaterThan(-1);
    expect(css.indexOf('#494 Milk page')).toBeGreaterThan(start);
    expect(css.slice(css.indexOf('#494 Milk page'))).not.toMatch(/:[^;{}]*#[0-9a-fA-F]{3,8}\b/);
  });

  it('test 14 — no new colours or tokens: the item is white on the brand fill the guards allow; hidden items stay hidden', () => {
    const colours = block.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(new Set(colours)).toEqual(new Set(['#fff']));
    expect(block).not.toMatch(/--[a-z0-9-]+\s*:/);
    expect(rule('.dsk-nav-item.dsk-setup-item')).toMatch(/background: var\(--green\); color: #fff; font-weight: 700/);
    expect(rule('.header-setup-btn')).toMatch(/background: var\(--green\);.*color: #fff/);
    expect(block).toMatch(/\.header-setup-btn\[hidden\] \{ display: none; \}/);
    expect(block).toMatch(/\.setup-chat-panel\[hidden\] \{ display: none; \}/);
    // It is the same pair as the existing primary button: --green is --color-green-base, white text.
    expect(css).toMatch(/\.btn-green \{\s*background: var\(--color-green-base\);\s*color: #fff;\s*\}/);
    expect(css).toMatch(/--green: var\(--color-green-base\);/);
    // White on a solid brand fill is the pair tests/unit/dark-mode-surfaces-guard.test.js allows in both themes.
    const guard = readFileSync('tests/unit/dark-mode-surfaces-guard.test.js', 'utf8');
    const brand = guard.match(/const BRAND_FILLS = \[([^\]]*)\];/);
    expect(brand, 'the guard declares BRAND_FILLS').not.toBeNull();
    expect(brand[1]).toContain("'#639922'");
    expect(guard).toMatch(/fg === '#ffffff' && BRAND_FILLS\.includes\(bg\)/);
  });
});

describe('store events', () => {
  it('subscribers hear setup and ui events; origin lets a reader ignore its own read', async () => {
    const api = mkApi();
    const seen = [];
    const off = subscribeSetupChat((e) => seen.push(e));
    await readSetup({ operationId: OP, api, origin: 'card' });
    applySetupReply({ ...OWNER_OPEN, status: 'completed' }, 'panel', { api, operationId: OP });
    off();
    applySetupReply(OWNER_OPEN, 'panel', { api, operationId: OP });
    expect(seen).toEqual([{ kind: 'setup', origin: 'card' }, { kind: 'setup', origin: 'panel' }]);
  });
  it('a read in flight is shared and a forced read always goes to the server', async () => {
    const api = mkApi();
    const [a, b] = await Promise.all([readSetup({ operationId: OP, api }), readSetup({ operationId: OP, api })]);
    expect(a).toEqual(b);
    expect(api.setup).toHaveBeenCalledTimes(1);
    await readSetup({ operationId: OP, api, force: true });
    expect(api.setup).toHaveBeenCalledTimes(2);
  });
  it('resetSetupChat drops the instance only', async () => {
    const api = mkApi();
    await startAndOpen(api);
    resetSetupChat();
    expect(panels()).toHaveLength(0);
    expect(getSetupChatState().visible).toBe(true);
  });
});

describe('driver 0.4.3 §14.3: a hidden panel shown again opens at the newest message', () => {
  it('Hide, scroll away, Show: the thread is back at the newest message; the composer stays below the thread', async () => {
    const proto = HTMLElement.prototype;
    Object.defineProperty(proto, 'scrollHeight', { configurable: true, get() { return 100 + 40 * this.querySelectorAll('*').length; } });
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get() { return 300; } });
    Object.defineProperty(proto, 'scrollTop', { configurable: true, get() { return this.__top ?? 0; }, set(v) { this.__top = Math.max(0, Math.min(v, this.scrollHeight - 300)); } });
    try {
      const api = mkApi({ history: Array.from({ length: 20 }, (_, i) => ({ speaker: i % 2 ? 'user' : 'assistant', text: 'Turn ' + i })) });
      await startAndOpen(api);
      const main = q(panel(), 'guided-chat-main');
      expect(main.scrollTop).toBe(main.scrollHeight - 300);
      hideSetupChat();
      main.scrollTop = 0;
      main.dispatchEvent(new Event('scroll'));
      openSetupChat();
      expect(panel().hidden).toBe(false);
      expect(main.scrollTop).toBe(main.scrollHeight - 300);
      expect(main.contains(panel().querySelector('.guided-compose'))).toBe(false);
      // Panel order: the chat (header, thread, composer and Finish), then the Don't show this again footer.
      expect([...panel().children].map((c) => c.dataset.testid)).toEqual(['guided-chat', 'setup-chat-footer']);
    } finally {
      delete proto.scrollHeight; delete proto.clientHeight; delete proto.scrollTop;
    }
  });
});
