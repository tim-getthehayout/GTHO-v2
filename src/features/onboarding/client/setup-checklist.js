/**
 * @file #437 P6f — the farm's setup checklist and the Finish / "Don't show this again" controls
 * (brief ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md §2, §5, §6, §16, §17). Shared by the dashboard
 * card, Settings → Guided setup and the guided chat. Counts and states come from the function's
 * `setup` reply only; nothing is computed or stored here. Built with el() only.
 */
import { el, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { isSetupLifecycleReleased } from '../../../data/schema-release.js';
import { errorKey } from './messages.js';

export { isSetupLifecycleReleased };

const DATA_ITEMS = new Set(['locations', 'groups', 'animal_classes', 'animals', 'feed_types', 'batches']);
const STATE_KEYS = { answered: 'onboarding.guided.state.answered', skipped: 'onboarding.guided.state.skipped', todo: 'onboarding.guided.state.untouched' };

/** The plain label of a checklist item (settings sections reuse the chat's section names). */
export const itemLabel = (id) => t(DATA_ITEMS.has(id) ? `onboarding.guided.item.${id}` : `onboarding.guided.section.${id}`);

/** Driver 0.4.3 brief §15.3: the reply's items still to do (state todo), in checklist order. */
export const openItemIds = (setup) => (setup?.items ?? []).filter((i) => i.state === 'todo').map((i) => i.item_id);

/**
 * Driver 0.4.3 brief §15.3: the Finish setup and Don't show this again confirm text. With items left it
 * names every one, in checklist order, with the checklist's labels, as "{x} of {n}" where n is this
 * farm's own checklist size; with none left it is the plain copy.
 * @param {object} setup the setup reply
 * @param {string} openKey copy with {x}, {n} and {items}
 * @param {string} plainKey copy when nothing is left
 * @param {string[]} [openIds] the open item ids (default: the reply's todo items)
 */
export function leftConfirmMessage(setup, openKey, plainKey, openIds = openItemIds(setup)) {
  const order = (setup?.items ?? []).map((i) => i.item_id);
  const rank = (id) => (order.includes(id) ? order.indexOf(id) : order.length);
  const ids = [...new Set(openIds ?? [])].sort((a, b) => rank(a) - rank(b));
  if (!ids.length) return t(plainKey);
  return t(openKey, { x: ids.length, n: Math.max(order.length, ids.length), items: ids.map(itemLabel).join(', ') });
}

/** A two-button confirm shown in place (copy from §17); resolves true on yes. */
export function inlineConfirm(host, message, yesKey, noKey) {
  return new Promise((resolve) => {
    const box = el('div', { className: 'guided-confirm', 'data-testid': 'guided-confirm', role: 'alertdialog' });
    const done = (answer) => { box.remove(); resolve(answer); };
    box.appendChild(el('p', { className: 'form-hint', 'data-testid': 'guided-confirm-text' }, [message]));
    box.appendChild(el('div', { className: 'btn-row' }, [
      el('button', { type: 'button', className: 'btn btn-green btn-sm', 'data-testid': 'guided-confirm-yes', onClick: () => done(true) }, [t(yesKey)]),
      el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'guided-confirm-no', onClick: () => done(false) }, [t(noKey)]),
    ]));
    host.appendChild(box);
  });
}

/**
 * The checklist rows: "Farm created" first (shown, not counted, D6), then the reply's items in
 * order. Owners get "Skip, none to add" on an open data area and Keep current / Skip on an open
 * settings section; everyone else sees the list read-only.
 * @param {object} setup the `setup` reply
 * @param {{owner: boolean, onItem?: (itemId: string, state: string) => void}} opts
 */
export function renderSetupChecklist(setup, { owner, onItem }) {
  const list = el('div', { className: 'guided-checklist', 'data-testid': 'setup-checklist' });
  list.appendChild(el('div', { className: 'guided-checklist-row', 'data-testid': 'setup-item', dataset: { item: 'farmCreated', state: 'answered' } }, [
    el('span', { className: 'guided-checklist-label' }, [t('onboarding.guided.item.farmCreated')]),
    el('span', { className: 'guided-checklist-state form-hint' }, [t(STATE_KEYS.answered)]),
  ]));
  for (const item of setup?.items ?? []) {
    const state = STATE_KEYS[item.state] ? item.state : 'todo';
    const row = el('div', { className: 'guided-checklist-row', 'data-testid': 'setup-item', dataset: { item: item.item_id, state } }, [
      el('span', { className: 'guided-checklist-label' }, [itemLabel(item.item_id)]),
      el('span', { className: 'guided-checklist-state form-hint' }, [t(STATE_KEYS[state])]),
    ]);
    if (owner && onItem && state === 'todo') {
      if (item.kind === 'data') {
        row.appendChild(el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'setup-dont-use', onClick: () => onItem(item.item_id, 'skipped') }, [t('onboarding.guided.dontUse')]));
      } else {
        row.appendChild(el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'setup-keep-current', onClick: () => onItem(item.item_id, 'answered') }, [t('onboarding.guided.keepCurrent')]));
        row.appendChild(el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'setup-skip', onClick: () => onItem(item.item_id, 'skipped') }, [t('onboarding.guided.skip')]));
      }
    }
    list.appendChild(row);
  }
  return list;
}

/**
 * Finish setup (Q-L1 B): offered when every item is done or skipped, and always available to the
 * owner while setup is open. The confirm lists what is still open; those are stored as skipped.
 * @param {{api: object, operationId: string, setup: object, onDone: (reply: object) => void}} opts
 */
export function renderFinishControl({ api, operationId, setup, onDone }) {
  const box = el('div', { className: 'guided-finish', 'data-testid': 'setup-finish-box' });
  if (!setup?.can_finish) return box;
  if (setup.offer_finish) box.appendChild(el('div', { className: 'form-hint', 'data-testid': 'setup-finish-offer' }, [t('onboarding.guided.finishOffer')]));
  const status = el('div', { className: 'auth-error', 'data-testid': 'setup-finish-error' });
  const button = el('button', { type: 'button', className: 'btn btn-outline btn-sm', 'data-testid': 'setup-finish' }, [t('onboarding.guided.finish')]);
  async function confirmAndFinish(openIds) {
    const message = leftConfirmMessage(setup, 'onboarding.guided.finishConfirmOpen', 'onboarding.guided.finishConfirm', openIds);
    if (!(await inlineConfirm(box, message, 'onboarding.guided.finishYes', 'onboarding.guided.finishNo'))) { button.disabled = false; return; }
    try {
      const reply = await api.setupFinish(operationId, true);
      clear(box);
      box.appendChild(el('div', { className: 'form-hint', 'data-testid': 'setup-finished', role: 'status' }, [t('onboarding.guided.finished')]));
      onDone?.(reply);
    } catch (err) {
      if (err?.code === 'setup-open-items' && Array.isArray(err.openItems)) { await confirmAndFinish(err.openItems); return; }
      status.textContent = t(errorKey(err?.code));
      button.disabled = false;
    }
  }
  button.addEventListener('click', () => {
    if (button.disabled) return;
    button.disabled = true;
    status.textContent = '';
    confirmAndFinish(openItemIds(setup));
  });
  box.appendChild(button);
  box.appendChild(status);
  return box;
}
