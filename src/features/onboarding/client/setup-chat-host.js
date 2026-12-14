/**
 * @file OI-0325 — the setup chat host. One guided setup chat per tab, as a side panel that stays
 * open while the farmer navigates (brief SETUP_CHAT_MENU_ITEM_OI-0325_2026-12-13.md, R1-R9).
 *
 * Three things live here:
 *   1. The setup STORE (R6): the last `setup` reply for this tab's farm. It is read once at paint and
 *      again only after an explicit event (card Approve or Skip, session start or end, Finish,
 *      Dismiss, Settings relaunch) or when the tab becomes visible after 5+ minutes hidden. Never
 *      on a route change. The header item, the dashboard card and Settings subscribe to it.
 *   2. The VISIBILITY rule (R1), `shouldShowSetupItem`: owner, enabled, assistant ready, setup open,
 *      and a session can start or is running. "Done" means the owner pressed Finish setup or
 *      Don't show this again (Q-M1 A), so the item stays after every item is answered.
 *   3. The single chat INSTANCE (R4): created lazily on the first open, kept alive while hidden
 *      (stream, typed text and any open Approve card survive), rebuilt on reload. Hide, route
 *      changes and mode switches only toggle visibility. The Q-P1 resume fires once per instance
 *      (chat.js `resumeTried`), so it never runs on a route change or a second open.
 * The host is torn down on sign-out and account switch, and when the owner finishes or dismisses.
 */
import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { isSetupLifecycleReleased, inlineConfirm, leftConfirmMessage } from './setup-checklist.js';
import { errorKey } from './messages.js';
import { openGuidedChat } from './chat.js';

/** R6: re-read the setup flags when the tab comes back after this long hidden. */
export const REFRESH_AFTER_HIDDEN_MS = 5 * 60 * 1000;
export const PANEL_ID = 'setup-chat-panel';
export const MODE_KEY = 'gtho_setup_chat_mode';
/** R3: at or above this width the panel is a side panel; below it, a phone sheet. */
export const DESKTOP_MIN_WIDTH = 900;

/**
 * R1. Who sees the menu item and the panel.
 * @param {object|null} setup the `setup` reply
 * @param {{fieldMode?: boolean}} [opts]
 */
export function shouldShowSetupItem(setup, { fieldMode = false } = {}) {
  if (!setup || fieldMode) return false;
  return setup.role === 'owner'
    && setup.enabled === true && setup.assistant_ready === true
    && (setup.status === 'not_started' || setup.status === 'in_progress')
    && (setup.can_start === true || setup.session_active === true);
}

const state = {
  api: null, operationId: null,
  cache: null, // { api, operationId, reply }
  inflight: null, // { api, operationId, promise }
  panel: null, chat: null, footer: null, isReady: undefined,
  shown: false, full: false, unread: false, onLeave: null,
  hashListener: null, keyListener: null, visListener: null, hiddenAt: null,
};
const listeners = new Set();

function notify(kind, origin = null) {
  for (const fn of [...listeners]) { try { fn({ kind, origin }); } catch { /* one listener must not break the others */ } }
}

/**
 * Subscribe to the store. The listener gets {kind: 'setup' | 'ui', origin}: 'setup' when a setup reply was
 * applied (origin names who read it, so a reader can ignore its own), 'ui' for show / hide / mode / unread.
 * @returns {() => void} unsubscribe
 */
export function subscribeSetupChat(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const fieldModeOn = () => !!globalThis.document?.body?.classList.contains('field-mode');

/** The cached reply for this api and operation, or null (the dashboard card and Settings reuse it). */
export function getCachedSetup(api, operationId) {
  const c = state.cache;
  return c && c.api === api && c.operationId === operationId ? c.reply : null;
}

/** What the header item needs to paint. */
export function getSetupChatState() {
  const setup = state.cache?.reply ?? null;
  const p = setup?.progress;
  const known = Number.isFinite(p?.done) && Number.isFinite(p?.total) && p.total > 0;
  return {
    visible: shouldShowSetupItem(setup, { fieldMode: fieldModeOn() }),
    open: state.shown, full: state.full, unread: state.unread,
    progress: known ? { done: p.done, total: p.total } : null,
    hasInstance: !!state.chat,
  };
}

/** Apply a setup reply (from a read, Finish, Dismiss or the chat). Hides and tears down when the item is no longer due. */
export function applySetupReply(reply, origin = null, ctx = {}) {
  if (!reply || typeof reply !== 'object') return;
  const api = ctx.api ?? state.api;
  const operationId = ctx.operationId ?? state.operationId;
  state.cache = { api, operationId, reply };
  if (state.chat && !shouldShowSetupItem(reply)) disposeInstance();
  else renderFooter();
  notify('setup', origin);
}

/**
 * Read the setup flags. Cached per (api, operation): without {force} a cached reply is returned with no
 * network call. A failed read returns null and keeps the previous state (R6: the item stays hidden when
 * the first read fails).
 */
export async function readSetup({ operationId, api, force = false, origin = 'host' } = {}) {
  const useApi = api ?? state.api;
  const op = operationId ?? state.operationId;
  if (!useApi || !op || typeof useApi.setup !== 'function') return null;
  if (!force) {
    const cached = getCachedSetup(useApi, op);
    if (cached) return cached;
    if (state.inflight && state.inflight.api === useApi && state.inflight.operationId === op) return state.inflight.promise;
  }
  const entry = { api: useApi, operationId: op, promise: null };
  entry.promise = (async () => {
    try {
      const reply = await useApi.setup(op);
      applySetupReply(reply, origin, { api: useApi, operationId: op });
      return reply;
    } catch {
      return null;
    } finally {
      if (state.inflight === entry) state.inflight = null;
    }
  })();
  state.inflight = entry;
  return entry.promise;
}

/**
 * Paint-time start (R6): remember the farm and api, read the flags once, and refresh when the tab comes
 * back after 5+ minutes hidden. Online and released only; otherwise the item stays hidden.
 * @param {{operationId: string, api: object, released?: number, isOnline?: () => boolean}} opts
 */
export async function startSetupChat({ operationId, api, released, isOnline = () => globalThis.navigator?.onLine !== false }) {
  if (!operationId || !api || !isSetupLifecycleReleased(released)) return null;
  if (state.operationId && state.operationId !== operationId) teardownSetupChat();
  state.api = api;
  state.operationId = operationId;
  installVisibilityRefresh();
  if (!isOnline()) return null;
  return readSetup({ operationId, api, origin: 'paint' });
}

function installVisibilityRefresh() {
  if (state.visListener || !globalThis.document) return;
  state.visListener = () => {
    if (document.visibilityState === 'hidden') { state.hiddenAt = Date.now(); return; }
    const was = state.hiddenAt;
    state.hiddenAt = null;
    if (was !== null && Date.now() - was >= REFRESH_AFTER_HIDDEN_MS && state.api && state.operationId) {
      void readSetup({ force: true, origin: 'visible' });
    }
  };
  document.addEventListener('visibilitychange', state.visListener);
}

// ---- the panel -------------------------------------------------------------------------------

const isPhone = () => (globalThis.innerWidth ?? DESKTOP_MIN_WIDTH) < DESKTOP_MIN_WIDTH;

function readRememberedMode() {
  try { return globalThis.sessionStorage?.getItem(MODE_KEY) === 'full'; } catch { return false; }
}
function rememberMode(full) {
  try { globalThis.sessionStorage?.setItem(MODE_KEY, full ? 'full' : 'side'); } catch { /* storage may be unavailable */ }
}

function paintPanel() {
  const panel = state.panel;
  if (!panel) return;
  panel.hidden = !state.shown;
  panel.dataset.mode = state.full ? 'full' : 'side';
  if (state.full) { panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); }
  else { panel.setAttribute('role', 'region'); panel.removeAttribute('aria-modal'); }
  const body = globalThis.document?.body;
  if (body) {
    body.classList.toggle('setup-chat-docked', state.shown && !state.full);
    body.classList.toggle('setup-chat-full', state.shown && state.full);
  }
  state.chat?.setFull?.(state.full);
}

function renderFooter() {
  const footer = state.footer;
  if (!footer) return;
  clear(footer);
  const setup = state.cache?.reply;
  if (!setup?.can_dismiss) return;
  const status = el('div', { className: 'auth-error', 'data-testid': 'setup-chat-dismiss-error', role: 'alert' });
  const link = el('button', { type: 'button', className: 'setup-chat-dismiss', 'data-testid': 'setup-chat-dismiss' }, [t('onboarding.guided.menu.dismiss')]);
  link.addEventListener('click', async () => {
    if (link.disabled) return;
    link.disabled = true;
    status.textContent = '';
    const yes = await inlineConfirm(footer, leftConfirmMessage(setup, 'onboarding.guided.dismissConfirmOpen', 'onboarding.guided.dismissConfirm'), 'onboarding.guided.dismissYes', 'onboarding.guided.dismissNo');
    if (!yes) { link.disabled = false; return; }
    try {
      const reply = await state.api.setupDismiss(state.operationId);
      applySetupReply(reply, 'panel');
    } catch (err) {
      status.textContent = t(errorKey(err?.code));
      link.disabled = false;
    }
  });
  footer.appendChild(link);
  footer.appendChild(status);
}

function setShown(shown) {
  state.shown = shown;
  if (shown) state.unread = false;
  paintPanel();
  if (shown) state.chat?.scrollToNewest?.(); // driver 0.4.3 §14.3: a panel shown again opens at the newest message
  notify('ui');
}

function ensureInstance(isReady) {
  if (state.chat || !globalThis.document) return;
  state.isReady = isReady;
  const panel = el('section', { id: PANEL_ID, className: 'setup-chat-panel', 'data-testid': 'setup-chat-panel', 'aria-label': t('onboarding.guided.menu.panelLabel'), hidden: '' });
  state.panel = panel;
  state.footer = el('div', { className: 'setup-chat-footer', 'data-testid': 'setup-chat-footer' });
  const api = state.api;
  const operationId = state.operationId;
  state.chat = openGuidedChat({
    operationId, api, root: panel, isReady,
    host: {
      onHide: () => hideSetupChat(),
      onToggleFull: () => setSetupChatFull(!state.full),
      readSetup: (force) => readSetup({ operationId, api, force, origin: 'chat' }),
      onSetupReply: (reply) => applySetupReply(reply, 'chat'),
      onAssistantDone: () => { if (!state.shown && !state.unread) { state.unread = true; notify('ui'); } },
    },
  });
  panel.appendChild(state.footer);
  document.body.appendChild(panel);
  renderFooter();
  state.hashListener = () => { if (state.shown && !state.full && isPhone()) hideSetupChat({ leave: false }); };
  window.addEventListener('hashchange', state.hashListener);
  state.keyListener = (e) => { if (e.key === 'Escape' && state.shown && state.full) setSetupChatFull(false); };
  document.addEventListener('keydown', state.keyListener);
}

function disposeInstance() {
  if (state.hashListener) window.removeEventListener('hashchange', state.hashListener);
  if (state.keyListener) document.removeEventListener('keydown', state.keyListener);
  state.hashListener = null;
  state.keyListener = null;
  try { state.chat?.close(); } catch { /* already gone */ }
  state.panel?.remove();
  state.chat = null;
  state.panel = null;
  state.footer = null;
  state.shown = false;
  state.full = false;
  state.unread = false;
  state.onLeave = null;
  const body = globalThis.document?.body;
  body?.classList.remove('setup-chat-docked', 'setup-chat-full');
  notify('ui');
}

/**
 * Open (or reveal) the one chat. Every entry point goes through here: the post-bootstrap hand-off, the
 * dashboard card and Settings pass {operationId, api}; the menu item passes nothing.
 * @param {{operationId?: string, api?: object, onLeave?: () => void, isReady?: () => boolean, full?: boolean}} [opts]
 *   full: true or false forces the mode (the hand-off opens the panel); omitted keeps the tab's remembered mode.
 */
export function openSetupChat({ operationId, api, onLeave, isReady, full } = {}) {
  if (api && state.api !== api) { if (state.chat) disposeInstance(); state.api = api; }
  if (operationId && state.operationId !== operationId) { if (state.chat) disposeInstance(); state.operationId = operationId; }
  if (!state.api || !state.operationId || !globalThis.document) return null;
  if (onLeave) state.onLeave = onLeave;
  const fresh = !state.chat;
  ensureInstance(isReady);
  if (typeof full === 'boolean') { state.full = full; rememberMode(full); }
  else if (fresh) state.full = readRememberedMode();
  setShown(true);
  return state.chat;
}

/** Hide keeps the instance alive (R4). {leave: false} skips the opener's onLeave (a phone tab tap). */
export function hideSetupChat({ leave = true } = {}) {
  if (!state.chat) return;
  setShown(false);
  const cb = state.onLeave;
  state.onLeave = null;
  if (leave) { try { cb?.(); } catch { /* the opener's refresh must not break Hide */ } }
}

export function toggleSetupChat() {
  if (state.shown) hideSetupChat(); else openSetupChat();
}

export function setSetupChatFull(full) {
  if (!state.chat) return;
  state.full = !!full;
  rememberMode(state.full);
  paintPanel();
  notify('ui');
}

/** Settings End / Start: the old conversation is over, so the next open builds a fresh instance. */
export function resetSetupChat() {
  if (state.chat) disposeInstance();
}

/** Sign-out, account switch and reload: nothing from the first account may reach the second (R4, test 11). */
export function teardownSetupChat() {
  if (state.chat) disposeInstance();
  if (state.visListener) document.removeEventListener('visibilitychange', state.visListener);
  state.visListener = null;
  state.hiddenAt = null;
  state.cache = null;
  state.inflight = null;
  state.api = null;
  state.operationId = null;
  try { globalThis.sessionStorage?.removeItem(MODE_KEY); } catch { /* ignore */ }
  notify('setup', 'teardown');
}

/** Test seam: back to a clean module (listeners too). */
export function _resetSetupChatHost() {
  teardownSetupChat();
  listeners.clear();
}
