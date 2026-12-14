/**
 * @file #437 P6f — the dashboard's "Finish setting up your farm" card (brief §6, Q-L4 A; §16.1
 * show_prompt; §17 copy and placement). The first block inside dashboard-screen. It is shown only
 * when the function's `setup` answer says show_prompt (owner, kill switch on, assistant ready,
 * rollout lists, state not_started or in_progress), never offline and never before the client
 * releases 066. Any failure leaves the slot empty: the dashboard is unaffected.
 */
import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { isSetupLifecycleReleased } from '../../../data/schema-release.js';
import { getOnboardingApi } from './api.js';
import { applySetupReply, getCachedSetup, openSetupChat, readSetup, subscribeSetupChat } from './setup-chat-host.js';
import { inlineConfirm, leftConfirmMessage } from './setup-checklist.js';
import { errorKey } from './messages.js';

/**
 * @param {string} operationId
 * @param {{api?: object, released?: number, isOnline?: () => boolean, openChat?: Function}} [deps]
 * @returns {HTMLElement} the slot (empty unless the card applies)
 */
export function renderSetupCard(operationId, deps = {}) {
  const slot = el('div', { 'data-testid': 'dashboard-setup-slot' });
  const released = deps.released ?? undefined;
  if (!isSetupLifecycleReleased(released) || !operationId) return slot;
  const isOnline = deps.isOnline ?? (() => globalThis.navigator?.onLine !== false);
  const openChat = deps.openChat ?? openSetupChat; // OI-0325: the one chat, in the host's panel
  const apiOf = async () => deps.api ?? await getOnboardingApi();

  function paint(setup) {
    clear(slot);
    if (!setup?.show_prompt) return;
    const continuing = setup.status === 'in_progress' || setup.session_active;
    const status = el('div', { className: 'auth-error', 'data-testid': 'setup-card-error' });
    const card = el('div', { className: 'card', 'data-testid': 'setup-card', dataset: { status: String(setup.status) } }, [
      el('h3', { className: 'settings-section-title', 'data-testid': 'setup-card-title' }, [
        t(setup.status === 'in_progress' ? 'onboarding.guided.card.titleContinue' : 'onboarding.guided.card.titleStart'),
      ]),
      el('div', { className: 'form-hint', 'data-testid': 'setup-card-progress' }, [
        t('onboarding.guided.card.progress', { done: setup.progress?.done ?? 0, total: setup.progress?.total ?? 0 }),
      ]),
    ]);
    const buttons = el('div', { className: 'btn-row' }, [
      el('button', {
        type: 'button', className: 'btn btn-green btn-sm', 'data-testid': 'setup-card-continue',
        onClick: async () => { const api = await apiOf(); if (api) openChat({ operationId, api }); },
      }, [t(continuing ? 'onboarding.guided.card.continue' : 'onboarding.guided.card.start')]),
      el('button', {
        type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'setup-card-dismiss',
        onClick: async () => {
          if (!(await inlineConfirm(card, leftConfirmMessage(setup, 'onboarding.guided.dismissConfirmOpen', 'onboarding.guided.dismissConfirm'), 'onboarding.guided.dismissYes', 'onboarding.guided.dismissNo'))) return;
          try {
            const api = await apiOf();
            const reply = await api.setupDismiss(operationId);
            applySetupReply(reply, 'card', { api, operationId }); // the menu item goes too (R1)
            paint(reply);
          } catch (err) {
            status.textContent = t(errorKey(err?.code));
          }
        },
      }, [t('onboarding.guided.card.dismiss')]),
    ]);
    card.appendChild(buttons);
    card.appendChild(status);
    slot.appendChild(card);
  }

  // R6: the read is the host store's (one call at paint, shared with the header); it is repeated only
  // when {force} asks for it. A failed read leaves the slot empty.
  async function load(force = false) {
    if (!isOnline()) { clear(slot); return; }
    try {
      const api = await apiOf();
      if (!api) return;
      const setup = await readSetup({ operationId, api, force, origin: 'card' });
      if (setup) paint(setup); else clear(slot);
    } catch {
      clear(slot);
    }
  }

  slot.reload = () => load(true);
  // Finish / Dismiss in the panel, a Settings relaunch or an Approve change the flags: repaint from the
  // store (no read). Ignores its own reads; stops once the dashboard has been replaced.
  let seen = false;
  const unsubscribe = subscribeSetupChat(async ({ kind, origin }) => {
    if (slot.isConnected) seen = true; else if (seen) { unsubscribe(); return; }
    if (kind !== 'setup' || origin === 'card') return;
    const api = await apiOf().catch(() => null);
    const cached = api ? getCachedSetup(api, operationId) : null;
    if (cached) paint(cached);
  });
  load();
  return slot;
}
